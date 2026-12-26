import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import type { PermissionKey } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../commission-payouts';
import { ORDERING_ORDER_VIEW, type OrdersInProgress } from '../../ordering';
import type { TodayOrdersAnswer, TodaySalesAnswer } from '../../reporting';
import type { DashboardViewer } from './ports/viewer-permissions';
import { ViewAdminNow, type AdminNowDependencies } from './use-cases/view-admin-now.use-case';

// `GET dashboard/admin/now` (dashboard v3, PR 2) on both Market fixtures: each part only behind its
// key, one that fails or is late leaves the others standing and is never 0, and an answer is kept
// for 60 seconds under the Market, its day and the viewer's permission set.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const START = Temporal.Instant.from('2026-11-22T01:00:00Z');
const ORDERS = ORDERING_ORDER_VIEW.key;
const MONEY = COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key;
const gate = createUseCaseGate(markets, {
  check: () => Promise.resolve({ allowed: true as const }),
});
const SALES = { currency: 'AUD' } as unknown as TodaySalesAnswer;
const COUNTS = { window: {} } as unknown as TodayOrdersAnswer;
const STAGES: OrdersInProgress = {
  'awaiting-acceptance': 1,
  'to-prepare': 2,
  ready: 3,
  'pickup-waiting': 1,
  shipped: 4,
};

describe.each(TEST_MARKETS)('the admin "now" parts in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const caller = (population: 'admin' | 'seller' = 'admin', inMarket = market) =>
    testCallContext(
      inMarket,
      testAuthenticatedActor(inMarket, {
        population,
        accountId: id(0xa1),
        sessionId: id(0x10a1),
        sellerId: population === 'seller' ? id(0xb1) : null,
      }),
    );
  type Read<T> = () => Promise<
    Result<T, { code: 'access.denied' } | { code: 'access.unavailable' }>
  >;
  let clock: FixedClock;
  let day: string;
  let asked: string[];
  let contexts: CallContext[];
  let signals: AbortSignal[];
  let viewer: DashboardViewer;
  let sales: Read<TodaySalesAnswer>;
  let stages: Read<OrdersInProgress>;

  const build = () => {
    const record = (name: string, context: CallContext) => {
      asked.push(name);
      contexts.push(context);
    };
    const deps = {
      viewer: { describe: () => Promise.resolve(ok(viewer)) },
      reporting: {
        resolvePeriod: () => ok({ current: { from: day, to: day } }),
        marketplaceTodaySales: (context: CallContext) => {
          record('sales', context);
          return sales();
        },
        marketplaceTodayOrders: (context: CallContext) => {
          record('orders', context);
          return Promise.resolve(ok(COUNTS));
        },
      },
      ordering: {
        ordersInProgress: (context: CallContext, query: { signal: AbortSignal }) => {
          record('stages', context);
          signals.push(query.signal);
          return stages();
        },
      },
      clock,
      timeoutMs: 40,
    } as unknown as AdminNowDependencies;
    return new ViewAdminNow(gate, deps);
  };
  const holding = (...permissionKeys: PermissionKey[]): DashboardViewer => ({
    population: 'admin',
    sellerId: null,
    sellerAccessState: null,
    permissionKeys,
  });

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    clock = new FixedClock(START);
    day = '2026-11-22';
    asked = [];
    contexts = [];
    signals = [];
    viewer = holding(ORDERS, MONEY);
    sales = () => Promise.resolve(ok(SALES));
    stages = () => Promise.resolve(ok(STAGES));
  });
  afterEach(() => jest.restoreAllMocks());

  it('asks each owner with the caller’s own context', async () => {
    const context = caller();
    expect(await build().execute(context, {})).toEqual(
      ok({
        generatedAt: START,
        todaySales: { status: 'ok', value: SALES },
        todayOrders: { status: 'ok', value: COUNTS },
        ordersInProgress: { status: 'ok', value: { countedAt: START, stages: STAGES } },
      }),
    );
    expect(asked.sort()).toEqual(['orders', 'sales', 'stages']);
    expect(contexts.every((one) => one === context)).toBe(true);
  });

  it('leaves out a part whose key the viewer lacks, without asking its owner', async () => {
    viewer = holding(ORDERS);
    expect(await build().execute(caller(), {})).toMatchObject({
      value: {
        todaySales: null,
        todayOrders: { status: 'ok' },
        ordersInProgress: { status: 'ok' },
      },
    });
    expect(asked.sort()).toEqual(['orders', 'stages']);
    asked = [];
    viewer = holding(MONEY);
    expect(await build().execute(caller(), {})).toMatchObject({
      value: { todaySales: { status: 'ok' }, todayOrders: null, ordersInProgress: null },
    });
    expect(asked).toEqual(['sales']);
    asked = [];
    viewer = holding();
    expect(await build().execute(caller(), {})).toMatchObject({
      value: { todaySales: null, todayOrders: null, ordersInProgress: null },
    });
    expect(asked).toEqual([]);
  });

  it('refuses a seller, and a viewer who is not an admin, before any owner', async () => {
    expect(await build().execute(caller('seller'), {})).toEqual(err({ code: 'access.denied' }));
    viewer = { ...viewer, population: 'seller' };
    expect(await build().execute(caller(), {})).toEqual(err({ code: 'access.denied' }));
    expect(asked).toEqual([]);
  });

  it('refuses an admin acting as a seller, before any owner', async () => {
    const own = caller();
    const actingAs = Object.assign(
      Object.create(Object.getPrototypeOf(own) as object) as object,
      own,
      { actor: { ...own.actor, actingAs: { sellerId: id(0xb3) } } },
    ) as CallContext;
    // The real gate refuses a hand-built context first; admitted here, the use case's own check answers.
    jest.spyOn(gate, 'admit').mockResolvedValueOnce(ok(actingAs));
    expect(await build().execute(actingAs, {})).toEqual(err({ code: 'access.denied' }));
    expect(asked).toEqual([]);
  });

  it('says error for a part that fails or throws, the rest stand, and asks it again', async () => {
    const now = build();
    sales = () => Promise.resolve(err({ code: 'access.unavailable' }));
    stages = () => Promise.reject(new Error('down'));
    const failed = {
      value: {
        todaySales: { status: 'error' },
        todayOrders: { status: 'ok' },
        ordersInProgress: { status: 'error' },
      },
    };
    expect(await now.execute(caller(), {})).toMatchObject(failed);
    asked = [];
    expect(await now.execute(caller(), {})).toMatchObject(failed);
    expect(asked.sort()).toEqual(['sales', 'stages']);
  });

  it('says error for a late part, and later loads join the read that still runs', async () => {
    const now = build();
    let finish: () => void = () => undefined;
    sales = () => new Promise((resolve) => (finish = () => resolve(ok(SALES))));
    stages = () => new Promise(() => undefined);
    const late = {
      value: {
        todaySales: { status: 'error' },
        todayOrders: { status: 'ok' },
        ordersInProgress: { status: 'error' },
      },
    };
    expect(await now.execute(caller(), {})).toMatchObject(late);
    // The time limit may ring a moment apart from the owner's signal.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(signals[0]!.aborted).toBe(true);
    expect(await now.execute(caller(), {})).toMatchObject(late);
    expect(asked.sort()).toEqual(['orders', 'sales', 'stages']);
    // Once it ends its answer is kept, for whoever loads next.
    finish();
    expect(await now.execute(caller(), {})).toMatchObject({
      value: { todaySales: { status: 'ok', value: SALES } },
    });
    expect(asked).toHaveLength(3);
  });

  it('leaves out a part its owner denies', async () => {
    sales = () => Promise.resolve(err({ code: 'access.denied' }));
    expect(await build().execute(caller(), {})).toMatchObject({ value: { todaySales: null } });
  });

  it('keeps an answer for 60 seconds, with the time it was counted', async () => {
    const now = build();
    await now.execute(caller(), {});
    clock.advance(Temporal.Duration.from({ seconds: 59 }));
    expect(await now.execute(caller(), {})).toMatchObject({
      value: { ordersInProgress: { value: { countedAt: START } } },
    });
    expect(asked).toHaveLength(3);
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    await now.execute(caller(), {});
    expect(asked).toHaveLength(6);
  });

  it('never shares an answer with another permission set or Market', async () => {
    const now = build();
    await now.execute(caller(), {});
    viewer = holding(ORDERS);
    await now.execute(caller(), {});
    expect(asked).toHaveLength(5);
    const other = TEST_MARKETS.find((one) => one !== code) as string;
    await now.execute(caller('admin', testMarketContext(other, PLATFORM_TENANT_ID)), {});
    expect(asked).toHaveLength(7);
  });

  it('asks for today again after the Market’s midnight, within the 60 seconds', async () => {
    const now = build();
    await now.execute(caller(), {});
    asked = [];
    day = '2026-11-23';
    clock.advance(Temporal.Duration.from({ seconds: 5 }));
    await now.execute(caller(), {});
    expect(asked.sort()).toEqual(['orders', 'sales']);
  });

  it('shares one running read between two loads at the same time', async () => {
    const now = build();
    await Promise.all([now.execute(caller(), {}), now.execute(caller(), {})]);
    expect(asked).toHaveLength(3);
  });
});
