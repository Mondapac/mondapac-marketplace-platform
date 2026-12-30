import { createHash } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { encodeAuditFields, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import {
  MONTH_END_READER,
  type MonthEndReader,
} from '../src/modules/reporting/application/ports/month-end-reader';
import { MONTH_END_STORE } from '../src/modules/reporting/application/ports/month-end-store';
import { REPORTING_AUDIT_ACTIONS } from '../src/modules/reporting/domain/audit';
import { parseMarketDay } from '../src/modules/reporting/domain/facts';
import type { MonthEndMonth } from '../src/modules/reporting/domain/month-end';
import type { MonthEndFigures } from '../src/modules/reporting/domain/month-end-figures';
import { AUDIT_WRITER, type AuditWriter } from '../src/platform/audit/audit-writer';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { OBJECT_STORE, type ObjectStore } from '../src/platform/storage/object-store';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { MemoryMonthEndStore } from './support/memory-month-end-store';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// Accounting > Month end over HTTP (accounting 3.2), on both Market fixtures, with the real guards, gate and
// use cases over a store in memory: the keys each route needs, the refusals that never repeat what was
// typed, money as strings, and a download that is never cached and always audited.

const START = Temporal.Instant.from('2026-12-26T23:30:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const CURRENCY: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
const VIEW = 'reporting.month-end.view';
const NOV = '2026-11' as MonthEndMonth;
const ZIP = Buffer.from('PK the files');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ACCOUNTS = {
  admin: id<'Account'>(0xa001),
  viewer: id<'Account'>(0xa002),
  reader: id<'Account'>(0xa003),
  creator: id<'Account'>(0xa004),
  loader: id<'Account'>(0xa005),
  writer: id<'Account'>(0xa006),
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

describe.each(TEST_MARKETS)('Accounting > Month end over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let audit: RecordingAudit;
  let store: MemoryMonthEndStore;
  let files: ObjectStore;
  const marketId = code as AccountState['marketId'];
  const market: MarketContext = testMarketContext(code, PLATFORM_TENANT_ID);
  const currency = CURRENCY[code] as string;

  const reader: MonthEndReader = {
    books: () => Promise.reject(new Error('only the worker')),
    firstSaleDay: () => Promise.resolve(parseMarketDay('2026-10-20')),
  };
  const figures = (goods: bigint, digest: string): MonthEndFigures => ({
    lines: [
      { line: 'sales.goods', unit: 'money', currency, value: goods },
      { line: 'sales.store-orders', unit: 'count', currency: '', value: 1n },
      { line: 'seller-balances.closing', unit: 'money', currency, value: null },
    ],
    parts: { sales: digest } as never,
    digest,
    incomplete: true,
  });
  /** A version of November as the worker leaves it. */
  const made = async (goods: bigint) => {
    const version = store.rows.length + 1;
    const requestedAt = START.subtract({ hours: 10 - version });
    await store.request(market, {
      ...{ id: id<'MonthEndPackage'>(0x100 + version), month: NOV, requestedBy: null, requestedAt },
    });
    const taken = (await store.take(market, requestedAt, requestedAt))!;
    const sha256 = createHash('sha256').update(ZIP).digest('hex');
    const file = { objectKey: `reporting/month-end/${code}/2026-11/x`, bytes: ZIP.length, sha256 };
    const outcome = { state: 'ready', version, file, figures: figures(goods, `d${version}`) };
    await store.finish(market, taken, outcome as never, requestedAt);
  };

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
          .overrideProvider(MONTH_END_STORE)
          .useValue(store)
          .overrideProvider(MONTH_END_READER)
          .useValue(reader)
          .overrideProvider(OBJECT_STORE)
          .useValue(files),
    }));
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
      reader: custom(1, [VIEW]),
      creator: custom(2, [VIEW, 'reporting.month-end.create']),
      loader: custom(3, [VIEW, 'reporting.month-end.download']),
      // Both keys, but not the one of the page.
      writer: custom(4, ['reporting.month-end.create', 'reporting.month-end.download']),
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
  const PATH = '/reporting/admin/month-ends';
  const get = (who: Who, query: Record<string, string> = {}, path = '') =>
    request(app!.getHttpServer()).get(`${PATH}${path}`).query(query).set(headers(who));
  const post = (who: Who, path: string, over: Record<string, string> = {}) =>
    request(app!.getHttpServer())
      .post(`${PATH}${path}`)
      .set({ ...headers(who), ...over })
      .send({});
  const create = (who: Who, month: string = NOV) => post(who, `/${month}/packages`);
  const download = (who: Who, version: number | string = 1) =>
    get(who, {}, `/2026-11/packages/${version}/file`)
      .buffer(true)
      .parse((reply, done) => {
        const chunks: Buffer[] = [];
        reply.on('data', (chunk: Buffer) => chunks.push(chunk));
        reply.on('end', () => done(null, Buffer.concat(chunks)));
      });

  beforeEach(() => {
    fakes.reset();
    audit = new RecordingAudit();
    store = new MemoryMonthEndStore();
    const down = () => Promise.reject(new Error('not this test'));
    files = { put: down, delete: down, list: down, get: () => Promise.resolve(ZIP) };
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('shows the months, one month and its files, money as strings, never cached', async () => {
    await made(1_000n);
    await made(900n);
    await boot();
    const list = await get('reader');
    expect(list.status).toBe(200);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.body).toMatchObject({
      ...{ currency, year: 2026, years: [2026] },
      months: [
        {
          month: '2026-11',
          latest: {
            version: 2,
            byAdmin: false,
            incomplete: true,
            bytes: ZIP.length,
            purgedAt: null,
          },
          lastRequest: { state: 'ready', failure: null },
          highlights: [
            { line: 'sales.goods', unit: 'money', currency, value: '900' },
            { line: 'seller-balances.closing', unit: 'money', currency, value: null },
          ],
        },
        { month: '2026-10', latest: null, lastRequest: null, highlights: [] },
      ],
    });
    // Never where the file is.
    expect(JSON.stringify(list.body)).not.toContain('reporting/month-end');

    const detail = await get('reader', {}, '/2026-11');
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      versions: [{ version: 2 }, { version: 1 }],
      changes: {
        parts: ['sales'],
        lines: [
          {
            ...{ line: 'sales.goods', wasThere: true, isThere: true },
            ...{ before: '1000', after: '900', difference: '-100' },
          },
        ],
      },
    });
    expect((detail.body as { lines: unknown[] }).lines).toHaveLength(3);
    const empty = await get('reader', {}, '/2026-10');
    expect(empty.body).toMatchObject({ versions: [], lines: [], changes: null });

    const file = await download('loader', 1);
    expect(file.status).toBe(200);
    expect(file.headers).toMatchObject({
      'cache-control': 'no-store',
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="mondapac-month-end-${code.toLowerCase()}-2026-11-v1.zip"`,
      'x-content-type-options': 'nosniff',
    });
    expect(ZIP.equals(file.body as Buffer)).toBe(true);
    expect(audit.rows).toMatchObject([
      { action: 'reporting.month-end-package.downloaded', after: { version: 1 } },
    ]);
  });

  it('takes a request, once, and audits it', async () => {
    await boot();
    const reply = await create('creator');
    expect([reply.status, reply.body]).toEqual([202, { created: true }]);
    expect((await create('admin')).body).toEqual({ created: false });
    expect(store.rows).toMatchObject([
      { month: '2026-11', requestedBy: ACCOUNTS.creator, state: 'waiting' },
    ]);
    expect(audit.rows).toMatchObject([{ action: 'reporting.month-end-package.requested' }]);
    expect((await create('creator', '2026-12')).body).toEqual({
      ...{ statusCode: 409, code: 'month-end.not-open' },
    });
  });

  it('refuses whoever lacks a key of a route, and a request without the CSRF token', async () => {
    await made(1_000n);
    await boot();
    const denied = { statusCode: 403, code: 'access.denied' };
    for (const who of ['viewer', 'writer'] as const) {
      for (const reply of [await get(who), await get(who, {}, '/2026-11'), await create(who)]) {
        expect(reply.body).toMatchObject(denied);
      }
      expect((await download(who)).status).toBe(403);
    }
    for (const who of ['reader', 'loader'] as const) {
      expect((await create(who)).body).toMatchObject(denied);
    }
    for (const who of ['reader', 'creator'] as const) {
      expect((await download(who)).status).toBe(403);
    }
    expect((await post('admin', '/2026-11/packages', { 'x-csrf-token': 'x' })).status).toBe(403);
    expect(audit.rows).toEqual([]);
    expect(store.rows).toHaveLength(1);
  });

  it('refuses bad input by its field, never repeats it, and says why there is no file', async () => {
    await made(1_000n);
    await boot();
    const field = (path: string) => ({
      ...{ statusCode: 400, code: 'validation.failed' },
      details: { fields: [{ path, code: 'format' }] },
    });
    expect((await get('admin', { year: '26x' })).body).toEqual(field('year'));
    expect((await get('admin', { Noor: '1' })).body).toEqual(field('query'));
    expect((await get('admin', {}, '/2026-13')).body).toEqual(field('month'));
    expect((await create('admin', 'Noor')).body).toEqual(field('month'));
    expect((await get('admin', {}, '/2026-11/packages/0/file')).body).toEqual(field('version'));
    const notFound = { statusCode: 404, code: 'month-end.not-found' };
    expect((await get('admin', {}, '/2026-12')).body).toEqual(notFound);
    expect((await get('admin', {}, '/2026-11/packages/9/file')).body).toEqual(notFound);
    store.rows[0] = { ...store.rows[0]!, purgedAt: START };
    expect((await get('admin', {}, '/2026-11/packages/1/file')).body).toEqual({
      ...{ statusCode: 410, code: 'month-end.purged' },
    });
    store.rows[0] = {
      ...store.rows[0],
      purgedAt: null,
      file: { ...store.rows[0].file!, sha256: '0' },
    };
    expect((await get('admin', {}, '/2026-11/packages/1/file')).body).toEqual({
      ...{ statusCode: 409, code: 'month-end.file-damaged' },
    });
    expect(audit.rows).toEqual([]);
  });
});
