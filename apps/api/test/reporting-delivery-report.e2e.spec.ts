import type { NestExpressApplication } from '@nestjs/platform-express';
import { encodeAuditFields, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { ORDERING_REPORTING_FACADE, type OrderingReportingFacade } from '../src/modules/ordering';
import {
  DELIVERY_REPORT_READER,
  type DeliveryReportReader,
  type DeliveryScope,
} from '../src/modules/reporting/application/ports/delivery-report-reader';
import { REPORTING_AUDIT_ACTIONS } from '../src/modules/reporting/domain/audit';
import { NO_FIGURES, type DeliveryFigures } from '../src/modules/reporting/domain/delivery-report';
import type { MarketDay } from '../src/modules/reporting/domain/facts';
import { SELLERS_FACADE, type SellersFacade } from '../src/modules/sellers';
import { AUDIT_WRITER, type AuditWriter } from '../src/platform/audit/audit-writer';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The delivery cost report over HTTP (PR 1.4), on both Market fixtures, with the real guards, gate
// and use cases over a fake reader: the keys each route needs (the default Viewer role is refused),
// the period rules as 400 with the field, the body's money as strings, names that fail without
// failing the report, and the file with its formula guard and its audit row without a figure.

const START = Temporal.Instant.from('2026-11-24T01:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const CURRENCY: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const STORE = id<'Seller'>(0x5e11);
const NAMELESS = id<'Seller'>(0x5e12);
const LOSS = id<'SellerOrder'>(0x7001);
const ACCOUNTS = {
  admin: id<'Account'>(0xa001),
  viewer: id<'Account'>(0xa002),
  report: id<'Account'>(0xa003),
  exporter: id<'Account'>(0xa004),
};
type Who = keyof typeof ACCOUNTS;

const FREE: DeliveryFigures = {
  ...NO_FIGURES,
  deliveries: 2,
  price: 2400n,
  freeDelivery: 2400n,
  quoted: 2000n,
  courierEstimate: 2000n,
  courierPrice: 2000n,
  courierCost: 2000n,
  result: -2000n,
};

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

describe.each(TEST_MARKETS)('the delivery cost report over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let audit: RecordingAudit;
  let reads: DeliveryScope[];
  let namesDown: boolean;
  const marketId = code as AccountState['marketId'];
  const market: MarketContext = testMarketContext(code, PLATFORM_TENANT_ID);
  const currency = CURRENCY[code] as string;

  const groups = <K>(key: K) => [
    { key, status: 'confirmed' as const, figures: FREE, disputed: { charges: 1, amount: 300n } },
    {
      key,
      status: 'waiting' as const,
      figures: { ...NO_FIGURES, deliveries: 1, price: 777n },
      disputed: { charges: 0, amount: 0n },
    },
  ];
  const seen = <T>(scope: DeliveryScope, answer: T): Promise<T> => {
    reads.push(scope);
    return Promise.resolve(answer);
  };
  const reader: DeliveryReportReader = {
    totals: (_m, scope) => seen(scope, []),
    byDay: (_m, scope) => seen(scope, groups('2026-11-23' as MarketDay)),
    byRoute: (_m, scope) =>
      seen(
        scope,
        groups({
          bookedFleet: null,
          quotedFleet: 'uber_direct',
          deliveryState: 'QLD',
          deliveryMethod: 'instant',
        }),
      ),
    byStore: (_m, scope) => seen(scope, [...groups(STORE), ...groups(NAMELESS)]),
    freeDelivery: (_m, scope) =>
      seen(scope, [{ reason: 'threshold' as const, deliveries: 2, amount: 2400n }]),
    cancelledQuotes: (_m, scope) => seen(scope, 0n),
    unplacedCharges: (_m, scope) =>
      seen(scope, [
        {
          issuedOn: '2026-11-23' as MarketDay,
          fleet: 'zoom2u',
          billed: { charges: 2, amount: 700n },
        },
      ]),
    biggestLosses: (_m, scope) =>
      seen(scope, [
        {
          sellerOrderId: LOSS,
          orderId: id<'Order'>(0x7002),
          sellerId: STORE,
          paidDay: '2026-11-23' as MarketDay,
          price: 1200n,
          freeDelivery: 1200n,
          refunded: 0n,
          buyerPaid: 0n,
          quoted: 1000n,
          courierEstimate: 1000n,
          courierPrice: 1000n,
          fees: 0n,
          invoiceOther: 0n,
          courierCost: 1000n,
          creditedByMistake: 0n,
          result: -1000n,
        },
      ]),
    backfill: () => Promise.resolve({ until: START, finished: false }),
  };
  // A name a spreadsheet would run as a formula.
  const names = (_context: unknown, ids: readonly string[]) => {
    if (namesDown) return Promise.reject(new Error('sellers down'));
    return Promise.resolve(
      ok(ids.map((sellerId) => ({ sellerId, storeName: sellerId === STORE ? '=1+1' : null }))),
    );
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
          .overrideProvider(DELIVERY_REPORT_READER)
          .useValue(reader),
    }));
    const sellers = app.get<SellersFacade>(SELLERS_FACADE, { strict: false });
    jest.spyOn(sellers, 'adminSellerNames').mockImplementation(names as never);
    jest.spyOn(sellers, 'sellerSummaries').mockImplementation(names as never);
    const ordering = app.get<OrderingReportingFacade>(ORDERING_REPORTING_FACADE, { strict: false });
    jest
      .spyOn(ordering, 'sellerOrderReferences')
      .mockImplementation(() =>
        namesDown
          ? Promise.reject(new Error('ordering down'))
          : Promise.resolve(ok([{ sellerOrderId: LOSS, reference: 'MP-7K3D-9QXA-1' }])),
      );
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
      report: custom(1, ['reporting.delivery-report.view']),
      // Every key of the daily export, but not the report's own.
      exporter: custom(2, [
        'reporting.marketplace-report.export',
        'commission-payouts.settlement.view',
        'ordering.order.view',
      ]),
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

  const get = (who: Who, query: Record<string, string> = {}, path = '') => {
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
    return request(app!.getHttpServer())
      .get(`/reporting/admin/delivery-report${path}`)
      .query(query)
      .set({
        'x-market-id': code,
        ...panelHeaders(code, 'admin'),
        cookie: `__Host-session-admin-${code}=${issued.token}`,
      });
  };
  const file = (who: Who, query: Record<string, string> = {}) => get(who, query, '/export');

  beforeEach(() => {
    fakes.reset();
    audit = new RecordingAudit();
    reads = [];
    namesDown = false;
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('answers the last 30 Market days by default, money as strings, never cached', async () => {
    await boot();
    const reply = await get('admin');
    expect(reply.status).toBe(200);
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(reply.body).toMatchObject({
      currency,
      period: { id: '30d', current: { from: '2026-10-26', to: '2026-11-24' }, days: 30 },
      totals: {
        deliveries: 2,
        confirmedDeliveries: 2,
        estimatedDeliveries: 0,
        otherInvoiceCharges: '0',
        result: '-2000',
        freeDeliveries: 2,
        averageCost: '1000',
      },
      billedNotCounted: { charges: 3, amount: '1000' },
      previous: { deliveries: 0, averageCost: null },
      changes: { buyersPaid: { state: 'na' } },
      notInResult: { waiting: 1, unknown: 0, notRecorded: 0, notCounted: 0 },
      history: { finished: false, completeFrom: '2026-11-25' },
      breakdowns: { stores: [{ storeName: '=1+1' }, { storeName: null }], otherStores: null },
      biggestLosses: [
        { reference: 'MP-7K3D-9QXA-1', storeName: '=1+1', reasons: ['free-delivery'] },
      ],
    });
    expect((reply.body as { daily: unknown[] }).daily).toHaveLength(30);
    expect(reads.every((scope) => scope.currency === currency)).toBe(true);
  });

  it('still answers the figures when no name can be read', async () => {
    await boot();
    namesDown = true;
    const reply = await get('admin');
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      totals: { result: '-2000' },
      biggestLosses: [{ sellerOrderId: LOSS, reference: null, storeName: null }],
    });
  });

  it('refuses the default Viewer role, and the export key without the report key, unread', async () => {
    await boot();
    const denied = { statusCode: 403, code: 'access.denied' };
    for (const who of ['viewer', 'exporter'] as const) {
      expect((await get(who)).body).toEqual(denied);
      expect((await file(who)).body).toEqual(denied);
    }
    // The report's key alone opens the page and not the file.
    expect((await get('report')).status).toBe(200);
    reads = [];
    expect((await file('report')).body).toEqual(denied);
    expect(reads).toEqual([]);
    expect(audit.rows).toEqual([]);
  });

  it.each([
    [{ from: '2025-10-24', to: '2026-11-24' }, [{ path: 'from', code: 'too-long' }]],
    [{ from: '2026-11-20', to: '2026-11-25' }, [{ path: 'to', code: 'future' }]],
    [{ period: 'year' }, [{ path: 'period', code: 'enum' }]],
    [{ period: '7d', sellerId: STORE }, [{ path: 'sellerId', code: 'unknown-field' }]],
  ])('answers 400 for %j on both routes and reads nothing', async (query, fields) => {
    await boot();
    const refused = { statusCode: 400, code: 'validation.failed', details: { fields } };
    expect((await get('admin', query as never)).body).toEqual(refused);
    expect((await file('admin', query as never)).body).toEqual(refused);
    expect(reads).toEqual([]);
    expect(audit.rows).toEqual([]);
  });

  it('refuses a breakdown it does not have', async () => {
    await boot();
    const reply = await file('admin', { breakdown: 'buyer' });
    expect(reply.status).toBe(400);
    expect(reply.body).toMatchObject({
      details: { fields: [{ path: 'breakdown', code: 'enum' }] },
    });
    expect(audit.rows).toEqual([]);
  });

  it('sends every store as a CSV, a formula in a name disarmed, and audits the download', async () => {
    await boot();
    const reply = await file('admin', {
      breakdown: 'store',
      from: '2026-11-01',
      to: '2026-11-23',
    });
    expect(reply.status).toBe(200);
    expect(reply.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(reply.headers['content-disposition']).toBe(
      'attachment; filename="delivery-costs-by-store-2026-11-01-2026-11-23.csv"',
    );
    const [header, ...lines] = reply.text.split('\r\n');
    expect(header).toContain(
      'Seller ID,Store,Currency,Deliveries,Deliveries with a confirmed cost,Delivery price',
    );
    const amounts = `${currency},2,2,2400,2400,0,0,2000,0,0,2000,0,-2000,1,0,0,0,1,300`;
    expect(lines).toEqual([
      `${STORE},'=1+1,${amounts}`,
      `${NAMELESS},,${amounts}`,
      `,No known delivery,${currency},0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,2,700`,
      '',
    ]);
    expect(audit.rows).toMatchObject([
      {
        action: 'reporting.delivery-report.exported',
        targetId: 'delivery-costs',
        after: { period: 'custom', days: 23, format: 'csv', rowCount: 3, breakdown: 'store' },
      },
    ]);
    // The audit row names the range and the count, never a figure or a store.
    expect(Object.keys(audit.rows[0]!.after as object).sort()).toEqual([
      'breakdown',
      'days',
      'format',
      'period',
      'rangeEnd',
      'rangeStart',
      'rowCount',
    ]);
  });

  it.each([
    ['courier', 'uber_direct'],
    ['state', 'QLD'],
    ['method', 'Instant'],
  ])('sends the rows by %s', async (breakdown, label) => {
    await boot();
    const reply = await file('admin', { breakdown, period: '7d' });
    expect(reply.text.split('\r\n')[1]).toMatch(new RegExp(`^${label},${currency},2,`));
  });

  it('sends one row per Market day by default, as XLSX when asked', async () => {
    await boot();
    const csv = await file('admin');
    expect(csv.text.split('\r\n')).toHaveLength(32);
    const xlsx = await file('admin', { format: 'xlsx', period: 'today' });
    expect(xlsx.headers['content-disposition']).toBe(
      'attachment; filename="delivery-costs-by-day-2026-11-24-2026-11-24.xlsx"',
    );
    expect(audit.rows).toMatchObject([
      { after: { breakdown: 'day', rowCount: 30 } },
      { after: { breakdown: 'day', format: 'xlsx', rowCount: 1 } },
    ]);
  });
});
