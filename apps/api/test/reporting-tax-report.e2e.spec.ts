import type { NestExpressApplication } from '@nestjs/platform-express';
import { encodeAuditFields, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import {
  BACKFILL_PROGRESS_STORE,
  type BackfillHistory,
  type BackfillProgressStore,
} from '../src/modules/reporting/application/ports/backfill-progress-store';
import {
  OWN_TAX_READER,
  type OwnTaxReader,
} from '../src/modules/reporting/application/ports/own-tax-reader';
import {
  OWN_TAX_SOURCES,
  type OwnTaxSources,
} from '../src/modules/reporting/application/ports/own-tax-sources';
import {
  SELLER_TAX_READER,
  type SellerTaxReader,
} from '../src/modules/reporting/application/ports/seller-tax-reader';
import { REPORTING_AUDIT_ACTIONS } from '../src/modules/reporting/domain/audit';
import { parseMarketDay } from '../src/modules/reporting/domain/facts';
import { SELLERS_FACADE, type SellersFacade } from '../src/modules/sellers';
import { AUDIT_WRITER, type AuditWriter } from '../src/platform/audit/audit-writer';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// Analytics > Tax over HTTP (tax section PR 2.3), on both Market fixtures, with the real guards, gate
// and use cases over fake readers: the keys each route needs, the refusals that never repeat what was
// typed, money as strings, and the files with their guard and their audit row without a figure.

const START = Temporal.Instant.from('2026-12-26T23:30:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const CURRENCY: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
const VIEW = 'reporting.tax-report.view';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const STORE = id<'Seller'>(0x5e11);
const ACCOUNTS = {
  admin: id<'Account'>(0xa001),
  viewer: id<'Account'>(0xa002),
  report: id<'Account'>(0xa003),
  exporter: id<'Account'>(0xa004),
};
type Who = keyof typeof ACCOUNTS;

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

/** Collects audit rows, each checked against reporting's catalogue definition (W4). */
class RecordingAudit implements AuditWriter {
  readonly rows: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    const definition = REPORTING_AUDIT_ACTIONS.find((d) => d.action === entry.action);
    if (definition === undefined) throw new Error(`audit: unknown action ${entry.action}`);
    const checked = encodeAuditFields(definition.after, entry.after, {
      isKnownPermissionKey: () => false,
    });
    if (!checked.ok) throw new Error(`audit: ${JSON.stringify(checked.error)}`);
    this.rows.push(entry);
    return Promise.resolve();
  }
}

describe.each(TEST_MARKETS)('Analytics > Tax over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let audit: RecordingAudit;
  let history: BackfillHistory;
  let reads: number;
  const marketId = code as AccountState['marketId'];
  const market: MarketContext = testMarketContext(code, PLATFORM_TENANT_ID);
  const currency = CURRENCY[code] as string;

  const seen = <T>(answer: T): Promise<T> => {
    reads += 1;
    return Promise.resolve(answer);
  };
  const ownTax: OwnTaxReader = {
    supplies: () =>
      seen([
        {
          ...{ supply: 'commission', status: 'registered', taxRecorded: true },
          ...{ items: 1, net: 1_000n, tax: 100n },
        },
      ]),
    costs: () => seen([]),
    ordersWithUnknownFees: () => seen(3),
  };
  const sellerTax: SellerTaxReader = {
    groups: () =>
      seen([
        {
          ...{ sellerId: STORE, status: 'registered', kind: 'sale', documents: 2, withoutTax: 0 },
          ...{ taxable: 1_100n, taxFree: 50n, unregistered: 0n, unrecorded: 0n, tax: 100n },
        },
      ]),
    sellerDays: () => Promise.reject(new Error('not this page')),
  };
  const sources: OwnTaxSources = {
    registrations: () => seen([{ registered: true, from: parseMarketDay('2025-07-01') }]),
    openTopics: () => seen(new Set(['own-registration', 'accounting-method', 'commission'])),
    registrationLimit: () => seen(null),
    costClaims: () =>
      seen([{ from: null, courierInvoices: 'claimed' as const, cardFees: 'claimed' as const }]),
    taxYearMonth: () => seen(7),
    reportPeriod: () => seen('month'),
  };
  // A name a spreadsheet would run as a formula.
  const names = (_context: unknown, ids: readonly string[]) =>
    Promise.resolve(ok(ids.map((sellerId) => ({ sellerId, storeName: '=1+1' }))));

  async function boot() {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(START))
          .overrideProvider(UNIT_OF_WORK)
          .useValue(new FakeUnitOfWork())
          .overrideProvider(AUDIT_WRITER)
          .useValue(audit)
          .overrideProvider(OWN_TAX_READER)
          .useValue(ownTax)
          .overrideProvider(SELLER_TAX_READER)
          .useValue(sellerTax)
          .overrideProvider(OWN_TAX_SOURCES)
          .useValue(sources),
    }));
    const progress = app.get<BackfillProgressStore>(BACKFILL_PROGRESS_STORE, { strict: false });
    jest.spyOn(progress, 'historyOf').mockImplementation(() => Promise.resolve(history));
    const sellers = app.get<SellersFacade>(SELLERS_FACADE, { strict: false });
    jest.spyOn(sellers, 'adminSellerNames').mockImplementation(names as never);
    jest.spyOn(sellers, 'sellerSummaries').mockImplementation(names as never);
    jest.spyOn(sellers, 'approvedStoreNames').mockResolvedValue(ok(new Map([[STORE, '=1+1']])));
    await app.get(SeedRoles).execute(testCallContext(market, 'system', 'export-0001'), {});
    const seeded = (seedCode: string) =>
      [...fakes.roles.values()].find(
        (r) => r.marketId === code && r.scope === 'platform' && r.seedCode === seedCode,
      )!.id;
    const custom = (n: number, permissionKeys: string[]) => {
      const role = id<'Role'>(0xc000 + n);
      fakes.seedRole({
        id: role,
        marketId,
        scope: 'platform',
        kind: 'custom',
        seedCode: null,
        seedVersion: null,
        sellerId: null,
        name: `Custom ${n}`,
        permissionKeys: permissionKeys,
        version: 1,
        createdAt: START,
      });
      return role;
    };
    const roles: Record<Who, Id<'Role'>> = {
      admin: seeded('platform-administrator'),
      viewer: seeded('viewer'),
      report: custom(1, [VIEW]),
      exporter: custom(2, [VIEW, 'reporting.tax-report.export']),
    };
    for (const [n, who] of (Object.keys(ACCOUNTS) as Who[]).entries()) {
      fakes.seedAccount({
        id: ACCOUNTS[who],
        marketId,
        population: 'admin',
        email: { typed: `${who}@Example.com`, normalized: `${who}@example.com` },
        displayName: who,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(0xe000 + n),
        marketId,
        accountId: ACCOUNTS[who],
        roleId: roles[who],
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    }
  }

  const headers = (who: Who) => {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      market,
      openSession({
        id: id<'Session'>(0xf200 + Object.keys(ACCOUNTS).indexOf(who)),
        marketId,
        accountId: ACCOUNTS[who],
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: START,
      }),
      issued.tokenHash,
    );
    return {
      'x-market-id': code,
      ...panelHeaders(code, 'admin'),
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  };
  const PATH = '/reporting/admin/tax-report';
  const get = (who: Who, query: Record<string, string> = {}, path = '') =>
    request(app!.getHttpServer()).get(`${PATH}${path}`).query(query).set(headers(who));
  const post = (who: Who, path: string, body: object) =>
    request(app!.getHttpServer()).post(`${PATH}${path}`).set(headers(who)).send(body);

  beforeEach(() => {
    fakes.reset();
    audit = new RecordingAudit();
    history = 'complete';
    reads = 0;
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('answers the period of the Tax settings, money as strings, never cached', async () => {
    await boot();
    const reply = await get('report');
    expect(reply.status).toBe(200);
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(reply.body).toMatchObject({
      ...{ currency, today: '2026-12-27' },
      period: { id: 'month', from: '2026-12-01', to: '2026-12-27' },
      own: {
        ...{ status: 'registered', history: 'complete', income: null },
        figures: {
          ...{ since: '2025-07-01', counted: null, waiting: 3, ordersWithUnknownFees: 3 },
          totals: { collected: '100', paid: null, toPay: null },
          deliveryTaxWhileNotRegistered: '0',
        },
      },
      sellers: { history: 'complete', totals: { sales: '1150', netTax: '100', known: 'complete' } },
    });
    const { rows } = (reply.body as { own: { figures: { rows: unknown[] } } }).own.figures;
    expect(rows[1]).toEqual({
      ...{ id: 'delivery', net: null, tax: null, waitsForAdviser: true },
      ...{ documents: 0, missing: 0, notClaimed: 0 },
    });
  });

  it('refuses whoever lacks a key of a route, unread', async () => {
    await boot();
    const denied = { statusCode: 403, code: 'access.denied' };
    for (const reply of [
      await get('viewer'),
      await get('report', { format: 'csv' }, '/export'),
      await post('report', '/sellers/list', {}),
      // The key of files does not open the sellers by name.
      await post('exporter', '/sellers/list', {}),
      await post('exporter', '/sellers/export', {}),
    ]) {
      expect(reply.body).toMatchObject(denied);
    }
    expect(reads).toBe(0);
    expect(audit.rows).toEqual([]);
  });

  it('refuses bad input by its field and never repeats it', async () => {
    await boot();
    const fields = async (reply: request.Test) => {
      const answer = await reply;
      expect(answer.status).toBe(400);
      expect(JSON.stringify(answer.body)).not.toContain('Noor');
      return (answer.body as { details: { fields: { path: string }[] } }).details.fields.map(
        ({ path }) => path,
      );
    };
    expect(await fields(get('admin', { period: '30d' }))).toEqual(['period']);
    expect(await fields(get('admin', { Noor: '1' }))).toEqual(['query']);
    expect(await fields(get('admin', { format: 'pdf' }, '/export'))).toEqual(['format']);
    const list = (body: object) => fields(post('admin', '/sellers/list', body));
    expect(await list({ view: 'Noor', q: 5, taxRecord: 'x', sort: 'sales' })).toEqual([
      ...['view', 'q', 'taxRecord'],
    ]);
    expect(await list({ q: 'Noor'.repeat(26) })).toEqual(['q']);
    expect(await list({ Noor: 1 })).toEqual(['body']);
    expect(await list({ sort: 'Noor' })).toEqual(['sort']);
    const file = (ids: unknown) => fields(post('admin', '/sellers/export', { ids }));
    expect(await file([`${STORE}:Noor`])).toEqual(['ids']);
    expect(await file([])).toEqual(['ids']);
    expect(await file(STORE)).toEqual(['ids']);
    expect(reads).toBe(0);
  });

  it('lists the sellers and exports them, the file guarded and audited', async () => {
    await boot();
    const reply = await post('admin', '/sellers/list', { q: '1+1', pageSize: 10 });
    expect(reply.status).toBe(200);
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(reply.body).toMatchObject({
      ...{ total: 1, page: 1, pageSize: 10, hasNext: false, history: 'complete', currency },
      items: [{ id: `${STORE}:registered`, name: '=1+1', taxable: '1100', netTax: '100' }],
    });
    const file = await post('admin', '/sellers/export', { ids: [`${STORE}:registered`] });
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toContain('seller-tax-2026-12-01-2026-12-27.csv');
    expect(file.text).toContain("'=1+1");
    expect(audit.rows).toMatchObject([
      { action: 'reporting.seller-tax-report.exported', after: { rowCount: 1 } },
    ]);
    expect(Object.keys(audit.rows[0]!.after!).sort()).toEqual([
      ...['days', 'format', 'period', 'rangeEnd', 'rangeStart', 'rowCount', 'selection'],
    ]);
  });

  it('exports Mondapac`s own part, and no file while there is no figure', async () => {
    await boot();
    const file = await get('exporter', { period: 'last-quarter' }, '/export');
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toContain('mondapac-tax-2026-07-01-2026-09-30');
    expect(file.text).toContain('waiting for adviser');
    history = 'running';
    const notReady = { statusCode: 409, code: 'tax-report.not-ready' };
    expect((await get('exporter', {}, '/export')).body).toEqual(notReady);
    expect((await post('admin', '/sellers/export', {})).body).toEqual(notReady);
    expect(audit.rows).toHaveLength(1);
  });
});
