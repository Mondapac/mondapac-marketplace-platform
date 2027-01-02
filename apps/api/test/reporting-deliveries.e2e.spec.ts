import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { ORDERING_REPORTING_FACADE, type OrderingReportingFacade } from '../src/modules/ordering';
import {
  DELIVERY_LIST_READER,
  type DeliveryListReader,
  type DeliveryListScope,
} from '../src/modules/reporting/application/ports/delivery-list-reader';
import { DELIVERY_REPORT_READER } from '../src/modules/reporting/application/ports/delivery-report-reader';
import type { DeliveryRecord, DeliverySort } from '../src/modules/reporting/domain/delivery-list';
import type { MarketDay } from '../src/modules/reporting/domain/facts';
import { SELLERS_FACADE, type SellersFacade } from '../src/modules/sellers';
import { AUDIT_WRITER } from '../src/platform/audit/audit-writer';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The Deliveries list over HTTP (delivery cost report, PR 2.3), on both Market fixtures, with the
// real guards, gate and use cases over a fake reader: the list keeps the key it always had, what the
// platform pays needs shipping's key too, a wrong key or value is a 400 that reads nothing, and an
// owner that does not answer costs a name, never the list.

const START = Temporal.Instant.from('2026-11-24T01:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const CURRENCY: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const DELIVERY = id<'SellerOrder'>(0x7001);
const STORE = id<'Seller'>(0x5e11);
const KEYS = {
  orders: ['ordering.order.view'],
  costs: ['ordering.order.view', 'shipping.carrier-delivery.view'],
  shipping: ['shipping.carrier-delivery.view'],
  report: ['reporting.delivery-report.view'],
} as const;
type Who = keyof typeof KEYS | 'viewer';
const PEOPLE: readonly Who[] = ['orders', 'costs', 'shipping', 'report', 'viewer'];
const AUDITED = {
  format: 'csv',
  rowCount: 1,
  selection: 'filter',
  customers: false,
  costs: true,
};
const DENIED = { statusCode: 403, code: 'access.denied' };

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe.each(TEST_MARKETS)('the deliveries list over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let reads: { scope: DeliveryListScope; sort: DeliverySort | null }[];
  let audited: AuditEntry[];
  const marketId = code as AccountState['marketId'];
  const market: MarketContext = testMarketContext(code, PLATFORM_TENANT_ID);
  const currency = CURRENCY[code] as string;
  const amount = (value: string) => ({ amount: value, currency });
  const record: DeliveryRecord = {
    sellerOrderId: DELIVERY,
    orderId: id<'Order'>(0x7002),
    sellerId: STORE,
    currency,
    paidAt: Temporal.Instant.from('2026-11-23T03:00:00Z'),
    paidDay: '2026-11-23' as MarketDay,
    deliveryMethod: 'instant',
    state: 'QLD',
    stage: 'delivered',
    quotedFleet: 'uber_direct',
    bookedFleet: 'uber_direct',
    price: 1200n,
    discount: 1200n,
    freeDeliveryReason: 'threshold',
    refunded: 0n,
    buyerPaid: 0n,
    quote: 1000n,
    margin: 200n,
    bookedPrice: null,
    fees: 0n,
    creditedByMistake: 0n,
    costStatus: 'estimate',
    courierPrice: 1000n,
    priceSource: 'quote',
    invoiceOther: 0n,
    cost: 1000n,
    result: -1000n,
  };
  const reader: DeliveryListReader = {
    page: (_market, scope, sort) => {
      reads.push({ scope, sort });
      return Promise.resolve([record]);
    },
    newest: (_market, scope) => {
      reads.push({ scope, sort: null });
      return Promise.resolve([record]);
    },
    count: () => Promise.resolve(1),
    tabCounts: (_market, _currency, overCap) =>
      Promise.resolve({
        all: 9,
        loss: 4,
        costOverCap: overCap?.length ?? null,
        inProgress: 3,
        delivered: 5,
        cancelled: 1,
      }),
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
          .useValue({
            record: (_context: unknown, entry: AuditEntry) => {
              // The seeded roles are audited too.
              if (entry.action.startsWith('reporting.')) audited.push(entry);
              return Promise.resolve();
            },
          })
          .overrideProvider(DELIVERY_REPORT_READER)
          .useValue({ backfill: () => Promise.resolve({ until: START, finished: false }) })
          .overrideProvider(DELIVERY_LIST_READER)
          .useValue(reader),
    }));
    const sellers = app.get<SellersFacade>(SELLERS_FACADE, { strict: false });
    const names = () => Promise.resolve(ok([{ sellerId: STORE, storeName: '=1+1' }]));
    jest.spyOn(sellers, 'adminSellerNames').mockImplementation(names as never);
    jest.spyOn(sellers, 'sellerSummaries').mockImplementation(names as never);
    jest
      .spyOn(sellers, 'searchStoreNames')
      .mockImplementation(() => Promise.resolve(ok({ sellerIds: [STORE], capped: false })));
    const ordering = app.get<OrderingReportingFacade>(ORDERING_REPORTING_FACADE, { strict: false });
    jest
      .spyOn(ordering, 'deliveriesOverCostCap')
      .mockImplementation(() => Promise.resolve(ok({ sellerOrderIds: [DELIVERY], capped: false })));
    jest
      .spyOn(ordering, 'deliveriesMatching')
      .mockImplementation(() =>
        Promise.resolve(ok({ sellerOrderIds: [], capped: false, searched: false })),
      );
    jest.spyOn(ordering, 'deliveryRowLabels').mockImplementation(() =>
      Promise.resolve(
        ok({
          rows: [
            {
              sellerOrderId: DELIVERY,
              reference: 'MP-7K3D-9QXA-1',
              accountId: id<'Account'>(0xb001),
              customer: { displayName: 'Dana', email: 'dana@example.com' },
              costOverCap: 'closed' as const,
            },
          ],
          customersFailed: false,
        }),
      ),
    );
    await app.get(SeedRoles).execute(testCallContext(market, 'system', 'deliveries-0001'), {});
    for (const [n, who] of PEOPLE.entries()) {
      let roleId = [...fakes.roles.values()].find(
        (role) => role.marketId === code && role.scope === 'platform' && role.seedCode === 'viewer',
      )!.id;
      if (who !== 'viewer') {
        roleId = id<'Role'>(0xc000 + n);
        fakes.seedRole({
          id: roleId,
          marketId,
          scope: 'platform',
          kind: 'custom',
          seedCode: null,
          seedVersion: null,
          sellerId: null,
          name: `Custom ${n}`,
          permissionKeys: [...KEYS[who]],
          version: 1,
          createdAt: START,
        });
      }
      fakes.seedAccount({
        id: id<'Account'>(0xa000 + n),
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
        accountId: id<'Account'>(0xa000 + n),
        roleId,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    }
    return { ordering, sellers };
  }

  const get = (who: Who, query: Record<string, string> = {}, path = '') => {
    const n = PEOPLE.indexOf(who);
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      market,
      openSession({
        id: id<'Session'>(0xf200 + n),
        marketId,
        accountId: id<'Account'>(0xa000 + n),
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: START,
      }),
      issued.tokenHash,
    );
    return request(app!.getHttpServer())
      .get(`/reporting/admin/deliveries${path}`)
      .query(query)
      .set({
        'x-market-id': code,
        ...panelHeaders(code, 'admin'),
        cookie: `__Host-session-admin-${code}=${issued.token}`,
      });
  };

  beforeEach(() => {
    fakes.reset();
    reads = [];
    audited = [];
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('answers the rows with their costs to an admin with both keys, never cached', async () => {
    await boot();
    const reply = await get('costs', { sort: 'result', direction: 'asc' });
    expect(reply.status).toBe(200);
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(reply.body).toEqual({
      deliveries: [
        {
          sellerOrderId: DELIVERY,
          orderId: record.orderId,
          reference: 'MP-7K3D-9QXA-1',
          sellerId: STORE,
          storeName: '=1+1',
          accountId: id(0xb001),
          customer: { displayName: 'Dana', email: 'dana@example.com' },
          paidAt: '2026-11-23T03:00:00Z',
          deliveryMethod: 'instant',
          state: 'QLD',
          stage: 'delivered',
          fleet: 'uber_direct',
          deliveryPrice: amount('1200'),
          freeDelivery: amount('1200'),
          freeDeliveryReason: 'threshold',
          refunded: amount('0'),
          buyerPaid: amount('0'),
          costOverCap: false,
          costs: {
            status: 'estimate',
            courier: 'uber_direct',
            fleetPrice: amount('1000'),
            margin: amount('200'),
            fallback: null,
            fees: amount('0'),
            creditedByMistake: amount('0'),
            courierPrice: amount('1000'),
            priceSource: 'quote',
            otherInvoiceCharges: amount('0'),
            courierCost: amount('1000'),
            result: amount('-1000'),
            wentOverCap: true,
          },
          actions: ['view-order'],
        },
      ],
      counts: { all: 9, loss: 4, costOverCap: 1, inProgress: 3, delivered: 5, cancelled: 1 },
      total: 9,
      page: 1,
      pageSize: 25,
      nextCursor: null,
      searchCapped: false,
      searchScope: null,
      costsAvailable: true,
      states: code === 'AU' ? ['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'] : ['ZA', 'ZB'],
      history: { finished: false, completeFrom: '2026-11-25' },
    });
    expect(reads).toMatchObject([
      { scope: { currency }, sort: { key: 'result', direction: 'asc' } },
    ]);
  });

  it('hides every cost from an admin who may only see orders, on both routes', async () => {
    await boot();
    const reply = await get('orders', { sort: 'result' });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      deliveries: [{ costs: null, buyerPaid: amount('0') }],
      counts: { loss: null },
      costsAvailable: false,
    });
    expect(reads[0]?.sort).toEqual({ key: 'paid', direction: 'desc' });
    reads = [];
    for (const query of [{ tab: 'loss' }, { courier: 'zoom2u' }, { costStatus: 'unknown' }]) {
      expect((await get('orders', query as never)).body).toEqual(DENIED);
      expect((await get('orders', query as never, '/export')).body).toEqual(DENIED);
    }
    expect(reads).toEqual([]);
    const file = await get(
      'orders',
      { columns: 'fleetPrice,result,costStatus,courier' },
      '/export',
    );
    expect(file.text.split('\r\n')[1]).toBe(`${record.orderId},delivered,,,,,,`);
  });

  it('refuses an admin without the orders key; the Viewer role reads no money total', async () => {
    await boot();
    for (const who of ['shipping', 'report'] as const) {
      expect((await get(who)).body).toEqual(DENIED);
      expect((await get(who, {}, '/export')).body).toEqual(DENIED);
    }
    expect(reads).toEqual([]);
    const reply = await get('viewer');
    expect(reply.status).toBe(200);
    const { deliveries, history, ...rest } = reply.body as Record<string, unknown>;
    expect(deliveries).toHaveLength(1);
    expect(history).toBeDefined();
    expect(JSON.stringify(rest)).not.toContain('amount');
  });

  it.each([
    [{ tab: 'ready' }, 'tab', 'value'],
    [{ from: '2026-11-31' }, 'from', 'format'],
    [{ from: '2026-11-20', to: '2026-11-19' }, 'from', 'after-to'],
    [{ state: 'queensland' }, 'state', 'format'],
    [{ fleet: 'not-recorded' }, 'fleet', 'format'],
    [{ search: 'x' }, 'search', 'length'],
    [{ paidFrom: '2026-11-20T00:00:00Z' }, 'paidFrom', 'unknown-field'],
  ])('answers 400 for %j on both routes and reads nothing', async (query, path, reason) => {
    await boot();
    const refused = {
      statusCode: 400,
      code: 'validation.failed',
      details: { fields: [{ path, code: reason }] },
    };
    expect((await get('costs', query as never)).body).toEqual(refused);
    expect((await get('costs', query as never, '/export')).body).toEqual(refused);
    expect(reads).toEqual([]);
  });

  it('keeps the two paging modes apart and page numbers within 1,000,000 rows', async () => {
    await boot();
    for (const [query, path, reason] of [
      [{ page: '40001', pageSize: '25' }, 'page', 'too-deep'],
      [{ limit: '25', sort: 'paid' }, 'sort', 'with-cursor'],
      [{ cursor: 'zzz' }, 'cursor', 'format'],
      [{ limit: '101' }, 'limit', 'range'],
    ] as const) {
      expect((await get('costs', query as never)).body).toMatchObject({
        details: { fields: [{ path, code: reason }] },
      });
    }
    // A file has no pages and no order of its own.
    expect((await get('costs', { sort: 'result' }, '/export')).status).toBe(400);
    expect(reads).toEqual([]);
  });

  it('answers the rows without the names nobody gave, and refuses a search it could not run', async () => {
    const { ordering } = await boot();
    jest.spyOn(ordering, 'deliveryRowLabels').mockRejectedValue(new Error('down'));
    jest.spyOn(ordering, 'deliveriesOverCostCap').mockRejectedValue(new Error('down'));
    jest
      .spyOn(ordering, 'deliveriesMatching')
      .mockResolvedValue(err({ code: 'access.unavailable' }));
    expect((await get('costs')).body).toMatchObject({
      deliveries: [{ reference: null, customer: null, costOverCap: null, storeName: '=1+1' }],
      counts: { costOverCap: null },
    });
    for (const path of ['', '/export']) {
      const reply = await get('costs', { search: 'dana' }, path);
      expect(reply.body).toEqual({ statusCode: 503, code: 'reporting.search-unavailable' });
    }
    // A file without its names would look whole.
    expect((await get('costs', {}, '/export')).status).toBe(503);
  });

  it('sends the file as an attachment, a formula in a name disarmed', async () => {
    await boot();
    const csv = await get('costs', { columns: 'store,result' }, '/export');
    expect(csv.headers).toMatchObject({
      'content-type': 'text/csv; charset=utf-8',
      'cache-control': 'no-store',
      'content-disposition': 'attachment; filename="delivery-costs-2026-11-24.csv"',
    });
    const loss = code === 'AU' ? '-10' : '-1000';
    expect(csv.text.split('\r\n')[1]).toBe(
      `${record.orderId},delivered,'=1+1,${STORE},${loss},${currency}`,
    );
    const xlsx = await get('costs', { format: 'xlsx', zone: 'Pacific/Auckland' }, '/export');
    expect(audited.map(({ action, after }) => [action, after])).toEqual([
      ['reporting.deliveries.exported', AUDITED],
      ['reporting.deliveries.exported', { ...AUDITED, format: 'xlsx', customers: true }],
    ]);
    expect(xlsx.headers['content-disposition']).toContain('delivery-costs-2026-11-24.xlsx');
  });
});
