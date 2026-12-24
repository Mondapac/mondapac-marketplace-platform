import { Logger } from '@nestjs/common';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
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
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import { emptyDay, type DayTotals } from '../domain/admin-kpi';
import type { OrderStatusRead, OrderStatusTallies } from '../domain/admin-health';
import type { MarketDay } from '../domain/facts';
import { EMPTY_LEDGER_SUMS, type LedgerKindSums } from '../domain/ledger';
import type { CategorySales } from '../domain/highlights';
import type { StateTallies } from '../domain/orders-by-state';
import { windowOf, type DayRange } from '../domain/period';
import { RegistryMarketZone } from '../infrastructure/registry-market-zone';
import type { AdminKpiDependencies } from './admin-kpi-flow';
import type {
  AdminKpiReader,
  CategoryTotals,
  DailyTotals,
  SellerTotals,
} from './ports/admin-kpi-reader';
import type { LedgerKpiReader, LedgerMatchFacts } from './ports/ledger-kpi-reader';
import {
  ViewMarketplaceFinanceKpis,
  type FinanceKpiDependencies,
} from './use-cases/view-marketplace-finance-kpis.use-case';
import { ViewMarketplaceOrdersByState } from './use-cases/view-marketplace-orders-by-state.use-case';
import { ViewMarketplaceOrderStatus } from './use-cases/view-marketplace-order-status.use-case';
import { ViewMarketplaceOperationsKpis } from './use-cases/view-marketplace-operations-kpis.use-case';
import { ViewMarketplaceActiveSellers } from './use-cases/view-marketplace-active-sellers.use-case';
import { ViewMarketplaceOnTimeRate } from './use-cases/view-marketplace-on-time-rate.use-case';
import { ViewMarketplacePaidOrders } from './use-cases/view-marketplace-paid-orders.use-case';
import { ViewMarketplaceTopCategory } from './use-cases/view-marketplace-top-category.use-case';
import { ViewMarketplaceTopCategories } from './use-cases/view-marketplace-top-categories.use-case';
import { ViewMarketplaceTopSellers } from './use-cases/view-marketplace-top-sellers.use-case';

// The admin KPI reads (dashboards upgrade phase 5) on both Market fixtures: today is the MARKET's
// day, the previous period is read next to the current one, money is in the Market's currency
// only, and only a platform admin acting as themselves is answered.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const gate = createUseCaseGate(markets, {
  check: () => Promise.resolve({ allowed: true as const }),
});
// 2026-11-22 14:30 UTC: already the 23rd in Brisbane (+10), still the 22nd in a UTC-8 Market.
const NOW = Temporal.Instant.from('2026-11-22T14:30:00Z');

class FakeReader implements AdminKpiReader {
  readonly calls: { currency: string; range: DayRange; marketId: string }[] = [];
  rows: DayTotals[] = [];
  refreshedAt: Temporal.Instant | null = null;
  sellers: SellerTotals[] = [];
  categories: CategoryTotals[] = [];
  sellerCount = 0;
  sellerCountCalls = 0;
  tallies: OrderStatusTallies = {
    paid: 0,
    cancelled: 0,
    delivered: 0,
    shipped: 0,
    refunded: { delivered: 0, shipped: 0, toShip: 0 },
  };
  delivery = { sameDay: 0, unknownMethod: 0 };
  readonly tallyCalls: { currency: string; range: DayRange; marketId: string }[] = [];

  orderStatusTallies(
    market: { marketId: string },
    currency: string,
    range: DayRange,
  ): Promise<OrderStatusRead> {
    this.tallyCalls.push({ currency, range, marketId: market.marketId });
    return Promise.resolve({ ...this.tallies, delivery: this.delivery });
  }

  stateTallies: StateTallies = { paid: 0, states: [] };
  readonly stateCalls: { currency: string; range: DayRange }[] = [];

  ordersByState(
    _market: { marketId: string },
    currency: string,
    range: DayRange,
  ): Promise<StateTallies> {
    this.stateCalls.push({ currency, range });
    return Promise.resolve(this.stateTallies);
  }

  sellersWithOrders(): Promise<number> {
    this.sellerCountCalls += 1;
    return Promise.resolve(this.sellerCount);
  }
  readonly categoryCalls: { currency: string; range: DayRange; limit: number }[] = [];

  topCategories(
    _market: { marketId: string },
    currency: string,
    range: DayRange,
    limit: number,
  ): Promise<CategoryTotals[]> {
    this.categoryCalls.push({ currency, range, limit });
    return Promise.resolve(this.categories.slice(0, limit));
  }
  previousCategories: CategoryTotals[] = [];
  readonly categorySalesCalls: { currency: string; range: DayRange; ids: readonly string[] }[] = [];

  categorySalesOf(
    _market: { marketId: string },
    currency: string,
    range: DayRange,
    ids: readonly string[],
  ): Promise<CategoryTotals[]> {
    this.categorySalesCalls.push({ currency, range, ids });
    return Promise.resolve(this.previousCategories.filter((row) => ids.includes(row.categoryId)));
  }

  /** The sales of every category, or of one, by the range's first day. */
  sales: (from: string, categoryId: string | null) => CategorySales = () => ({
    salesAmount: 0n,
    orders: 0,
  });
  paid: (from: string) => number = () => 0;

  categorySales(
    _market: { marketId: string },
    _currency: string,
    range: DayRange,
    categoryId: string | null,
  ): Promise<CategorySales> {
    return Promise.resolve(this.sales(range.from, categoryId));
  }

  paidSellerOrders(
    _market: { marketId: string },
    _currency: string,
    range: DayRange,
  ): Promise<number> {
    return Promise.resolve(this.paid(range.from));
  }

  readonly topCalls: { currency: string; range: DayRange; limit: number }[] = [];

  topSellers(
    _market: { marketId: string },
    currency: string,
    range: DayRange,
    limit: number,
  ): Promise<SellerTotals[]> {
    this.topCalls.push({ currency, range, limit });
    return Promise.resolve(this.sellers.slice(0, limit));
  }

  dailyTotals(
    market: { marketId: string },
    currency: string,
    range: DayRange,
  ): Promise<DailyTotals> {
    this.calls.push({ currency, range, marketId: market.marketId });
    const days = this.rows.filter((row) => row.day >= range.from && row.day <= range.to);
    return Promise.resolve({ days, refreshedAt: this.refreshedAt });
  }
}

/** The ledger reads of the finance answer's net figures (dashboards v2 PR 6). */
class FakeLedger implements LedgerKpiReader {
  readonly ranges: DayRange[] = [];
  finished = true;
  failing = false;
  match: LedgerMatchFacts = { paid: [], commission: [], knownUnpaid: new Set() };
  sums: (range: DayRange) => LedgerKindSums = () => EMPTY_LEDGER_SUMS;

  rangeSums(_market: unknown, _currency: string, range: DayRange) {
    this.ranges.push(range);
    if (this.failing) return Promise.reject(new TypeError('down'));
    return Promise.resolve({ sums: this.sums(range), refreshedAt: null });
  }
  matchFacts() {
    return Promise.resolve(this.match);
  }
  backfillState() {
    return Promise.resolve({ finished: this.finished, failedFacts: 0 });
  }
}

/** A week with one matched seller order a day ending yesterday: the readiness minimum. */
const busyWeek = (today: string): LedgerMatchFacts => {
  const rows = Array.from({ length: 7 }, (_, n) => ({
    sellerOrderId: `so-${n}`,
    day: Temporal.PlainDate.from(today)
      .subtract({ days: n + 1 })
      .toString() as MarketDay,
  }));
  return { paid: rows, commission: rows, knownUnpaid: new Set() };
};

const commissionSums = (charged: bigint, refunded: bigint): LedgerKindSums => ({
  ...EMPTY_LEDGER_SUMS,
  commission: { amount: charged, baseAmount: 0n },
  'refund-commission': { amount: refunded, baseAmount: 0n },
});

describe.each(TEST_MARKETS)('the admin KPIs in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const zone = new RegistryMarketZone(markets);
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: id(0xa1),
      sessionId: id(0x10a1),
      sellerId: null,
    }),
  );
  const seller = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'seller',
      accountId: id(0xb1),
      sessionId: id(0x10b1),
      sellerId: id(0x5e11),
    }),
  );
  let reader: FakeReader;
  let ledger: FakeLedger;
  let deps: FinanceKpiDependencies;
  const today = (): string => NOW.toZonedDateTimeISO(zone.zoneOf(market)).toPlainDate().toString();

  beforeEach(() => {
    reader = new FakeReader();
    ledger = new FakeLedger();
    deps = {
      unitOfWork: {
        run: (_market: unknown, work: () => Promise<unknown>) => work(),
      } as unknown as AdminKpiDependencies['unitOfWork'],
      reader,
      zone,
      clock: new FixedClock(NOW),
      ledger,
    };
  });

  it('withholds net revenue and take rate until the ledger is ready (FE-066)', async () => {
    ledger.finished = false;
    const out = await new ViewMarketplaceFinanceKpis(gate, deps).execute(admin, { period: '7d' });
    expect(out.ok && out.value.net).toMatchObject({
      readiness: { ready: false, reason: 'backfill-not-finished' },
      current: null,
      previous: null,
      takeRate: { current: null, previous: null },
      deltas: { total: { state: 'na' }, commission: { state: 'na' } },
    });
  });

  it('answers net revenue of both ranges once ready: partial, no total, take rate from the commission only', async () => {
    ledger.match = busyWeek(today());
    const out = await new ViewMarketplaceFinanceKpis(gate, deps).execute(admin, { period: '7d' });
    if (!out.ok) throw new Error('expected an answer');
    const period = out.value.period;
    ledger.ranges.length = 0;
    reader.rows = [
      { ...emptyDay(today() as never), ordersPaid: 3, goodsAmount: 110_000n, goodsTax: 10_000n },
      {
        ...emptyDay(period.previous.to),
        ordersPaid: 3,
        goodsAmount: 110_000n,
        goodsTax: 10_000n,
      },
    ];
    ledger.sums = (range) =>
      range.from === period.current.from
        ? commissionSums(13_500n, 300n)
        : commissionSums(12_000n, 0n);
    const again = await new ViewMarketplaceFinanceKpis(gate, deps).execute(admin, {
      period: '7d',
    });
    if (!again.ok || again.value.net === null) throw new Error('expected net figures');
    const net = again.value.net;
    expect(ledger.ranges).toEqual([period.current, period.previous]);
    expect(net.readiness.ready).toBe(true);
    expect(net.current?.currency).toBe(zone.currencyOf(market));
    expect(net.current?.components.commission).toEqual({ status: 'available', amount: 13_200n });
    expect(net.current?.total).toEqual({
      status: 'partial',
      missing: ['deliveryMargin', 'platformFundedDiscounts', 'platformFundedCashback', 'fleetFees'],
    });
    expect(net.current?.total).not.toHaveProperty('amount');
    // 13,200 of 100,000 GMV without GST; the previous range 12,000 of 100,000.
    expect(net.takeRate.current).toMatchObject({
      status: 'partial',
      rateBp: 1320,
      basis: ['commission'],
    });
    expect(net.takeRate.previous).toMatchObject({ status: 'partial', rateBp: 1200 });
    expect(net.deltas.commission).toEqual({ value: 1000, direction: 'up', state: 'ok' });
    expect(net.deltas.total.state).toBe('na');
    expect(net.deltas.takeRateBp).toEqual({ value: 120, direction: 'up', state: 'ok' });
  });

  it('keeps GMV when only the ledger read fails (net is null)', async () => {
    ledger.failing = true;
    reader.rows = [{ ...emptyDay(today() as never), ordersPaid: 1, goodsAmount: 1_000n }];
    const out = await new ViewMarketplaceFinanceKpis(gate, deps).execute(admin, { period: '7d' });
    expect(out.ok && out.value.net).toBeNull();
    expect(out.ok && out.value.current.gmvWithTax).toBe(1_000n);
  });

  it('answers the orders by status of the Market days, refunded apart, and the same-day share of paid', async () => {
    reader.delivery = { sameDay: 4, unknownMethod: 0 };
    reader.tallies = {
      paid: 20,
      cancelled: 1,
      delivered: 10,
      shipped: 5,
      refunded: { delivered: 1, shipped: 0, toShip: 1 },
    };
    const out = await new ViewMarketplaceOrderStatus(gate, deps).execute(admin, {
      period: '30d',
    });
    if (!out.ok) throw new Error('expected an answer');
    expect(out.value.period.current.to).toBe(today());
    expect(reader.tallyCalls).toEqual([
      {
        currency: zone.currencyOf(market),
        range: out.value.period.current,
        marketId: market.marketId,
      },
    ]);
    expect(out.value.counts).toEqual({
      paid: 20,
      toShip: 3,
      shipped: 5,
      delivered: 9,
      cancelled: 1,
      refunded: 2,
      cancelledRateBp: 500,
      refundedRateBp: 1000,
    });
    expect(out.value.sameDayShare).toEqual({
      status: 'available',
      sameDay: 4,
      paid: 20,
      rateBp: 2000,
    });
    expect(out.value.timezone).toBe(zone.zoneOf(market));
    expect(out.value.window).toEqual(windowOf(out.value.period.current, zone.zoneOf(market)));
  });

  it('answers the same-day share as not-enough-data below 5 paid, and not-available while a method is unknown', async () => {
    const useCase = new ViewMarketplaceOrderStatus(gate, deps);
    reader.tallies = { ...reader.tallies, paid: 4 };
    reader.delivery = { sameDay: 4, unknownMethod: 0 };
    const few = await useCase.execute(admin, { period: '7d' });
    expect(few.ok && few.value.sameDayShare).toEqual({
      status: 'not-enough-data',
      paid: 4,
      minimum: 5,
    });
    reader.tallies = { ...reader.tallies, paid: 40 };
    reader.delivery = { sameDay: 10, unknownMethod: 2 };
    const pending = await useCase.execute(admin, { period: '7d' });
    expect(pending.ok && pending.value.sameDayShare).toEqual({
      status: 'not-available',
      reason: 'method-unknown',
      unknownMethod: 2,
    });
    // The orders card still answers: only the share is withheld.
    expect(pending.ok && pending.value.counts.paid).toBe(40);
  });

  it('reads a custom range of the order status as asked, and refuses one ending after the Market today', async () => {
    const to = Temporal.PlainDate.from(today());
    const from = to.subtract({ months: 13 }).add({ days: 1 });
    const range = { from: from.toString() as MarketDay, to: to.toString() as MarketDay };
    const useCase = new ViewMarketplaceOrderStatus(gate, deps);
    const out = await useCase.execute(admin, { period: range });
    if (!out.ok) throw new Error('expected an answer');
    expect(out.value.period.current).toEqual(range);
    expect(reader.tallyCalls.map((call) => call.range)).toEqual([range]);
    const future = { from: range.from, to: to.add({ days: 1 }).toString() as MarketDay };
    const refused = await useCase.execute(admin, { period: future });
    expect(refused.ok === false && refused.error.code).toBe('validation.failed');
    expect(reader.tallyCalls).toHaveLength(1);
  });

  it('answers the order status read as unavailable when the store fails, and refuses a seller', async () => {
    reader.orderStatusTallies = () => Promise.reject(new TypeError('down'));
    const useCase = new ViewMarketplaceOrderStatus(gate, deps);
    expect(await useCase.execute(admin, { period: '7d' })).toEqual({
      ok: false,
      error: { code: 'access.unavailable' },
    });
    expect((await useCase.execute(seller, { period: '7d' })).ok).toBe(false);
  });

  it('answers the orders by delivery state of the Market days, read once, never unknown folded into a state', async () => {
    reader.stateTallies = {
      paid: 20,
      states: [
        { state: 'NSW', orders: 5 },
        { state: 'QLD', orders: 12 },
      ],
    };
    const out = await new ViewMarketplaceOrdersByState(gate, deps).execute(admin, {
      period: '7d',
    });
    if (!out.ok) throw new Error('expected an answer');
    expect(out.value.byState).toEqual({
      status: 'available',
      paid: 20,
      states: [
        { state: 'QLD', orders: 12, shareBp: 6000 },
        { state: 'NSW', orders: 5, shareBp: 2500 },
      ],
      other: null,
      unknown: { orders: 3, shareBp: 1500 },
    });
    expect(reader.stateCalls).toHaveLength(1);
    expect(reader.stateCalls[0]?.range).toEqual(out.value.period.current);
  });

  it('answers orders by state as not-enough-data below 5 paid, refuses a seller and an acting-as admin, and fails closed when the store fails', async () => {
    const useCase = new ViewMarketplaceOrdersByState(gate, deps);
    reader.stateTallies = { paid: 4, states: [{ state: 'QLD', orders: 4 }] };
    const few = await useCase.execute(admin, { period: '7d' });
    expect(few.ok && few.value.byState).toEqual({
      status: 'not-enough-data',
      paid: 4,
      minimum: 5,
    });
    expect((await useCase.execute(seller, { period: '7d' })).ok).toBe(false);
    const actingAs = Object.assign(
      Object.create(Object.getPrototypeOf(admin) as object) as object,
      admin,
      { actor: { ...admin.actor, actingAs: { sellerId: id(0x5e12) } } },
    ) as typeof admin;
    expect(await useCase.execute(actingAs, { period: '7d' })).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    reader.ordersByState = () => Promise.reject(new TypeError('down'));
    expect(await useCase.execute(admin, { period: '7d' })).toEqual({
      ok: false,
      error: { code: 'access.unavailable' },
    });
  });

  it('clamps buckets the separate snapshots drifted below zero and logs the shortfall, never an error', async () => {
    // One order moved shipped -> delivered between the counts: counted in both.
    reader.tallies = {
      paid: 3,
      cancelled: 1,
      delivered: 2,
      shipped: 1,
      refunded: { delivered: 0, shipped: 0, toShip: 0 },
    };
    const warnings = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const out = await new ViewMarketplaceOrderStatus(gate, deps).execute(admin, {
        period: '7d',
      });
      if (!out.ok) throw new Error('expected an answer, not an error state');
      expect(out.value.counts).toMatchObject({ paid: 3, toShip: 0, shipped: 1, delivered: 2 });
      expect(warnings.mock.calls.map(([entry]) => entry as unknown)).toEqual([
        {
          msg: 'reporting.order-status.drift-clamped',
          shortfall: { toShip: 1, shipped: 0, delivered: 0 },
          paid: 3,
          marketId: market.marketId,
          correlationId: admin.correlationId,
        },
      ]);
    } finally {
      warnings.mockRestore();
    }
  });

  it('logs nothing for a consistent set of tallies', async () => {
    const warnings = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      expect(
        (await new ViewMarketplaceOrderStatus(gate, deps).execute(admin, { period: '7d' })).ok,
      ).toBe(true);
      expect(warnings).not.toHaveBeenCalled();
    } finally {
      warnings.mockRestore();
    }
  });

  it('refuses an acting-as session (Login as Seller) the order status, before any read', async () => {
    const actingAs = Object.assign(
      Object.create(Object.getPrototypeOf(admin) as object) as object,
      admin,
      { actor: { ...admin.actor, actingAs: { sellerId: id(0x5e12) } } },
    ) as typeof admin;
    expect(
      await new ViewMarketplaceOrderStatus(gate, deps).execute(actingAs, { period: '7d' }),
    ).toEqual({ ok: false, error: { code: 'access.denied' } });
    expect(reader.tallyCalls).toHaveLength(0);
  });

  it('counts today in the Market day and reads the Market currency, current and previous', async () => {
    const out = await new ViewMarketplaceFinanceKpis(gate, deps).execute(admin, { period: '7d' });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.value.period.current.to).toBe(today());
    expect(out.value.currency).toBe(zone.currencyOf(market));
    expect(reader.calls).toHaveLength(2);
    expect(new Set(reader.calls.map((call) => call.currency))).toEqual(
      new Set([zone.currencyOf(market)]),
    );
    expect(reader.calls[0]!.range).toEqual(out.value.period.current);
    expect(reader.calls[1]!.range).toEqual(out.value.period.previous);
    expect(out.value.series).toHaveLength(7);
    expect(out.value.previousSeries).toHaveLength(7);
  });

  it('puts the money of the days into the numbers, refunds apart', async () => {
    const day = today();
    reader.rows = [
      {
        ...emptyDay(day as never),
        ordersPaid: 2,
        goodsAmount: 40_000n,
        goodsTax: 3_636n,
        refunds: 1,
        refundGoodsAmount: -10_000n,
        refundGoodsTax: -909n,
      },
    ];
    reader.refreshedAt = NOW.subtract({ minutes: 3 });
    const out = await new ViewMarketplaceFinanceKpis(gate, deps).execute(admin, {
      period: 'today',
    });
    expect(out.ok && out.value.current).toMatchObject({
      gmvWithTax: 40_000n,
      refundedWithTax: 10_000n,
      netSalesWithTax: 30_000n,
      averageOrderWithTax: 20_000n,
    });
    expect(out.ok && out.value.refreshedAt).toEqual(NOW.subtract({ minutes: 3 }));
    expect(out.ok && out.value.deltas.gmvWithTax.state).toBe('na');
  });

  it('keeps the order numbers when only the sellers count cannot be read', async () => {
    reader.rows = [{ ...emptyDay(today() as never), ordersPaid: 5 }];
    reader.sellersWithOrders = () => Promise.reject(new TypeError('boom'));
    const out = await new ViewMarketplaceOperationsKpis(gate, deps).execute(admin, {
      period: 'month',
    });
    expect(out.ok && out.value.sellersWithOrders).toBeNull();
    expect(out.ok && out.value.current.ordersPaid).toBe(5);
  });

  it('answers the operations numbers with no money in them', async () => {
    reader.rows = [
      { ...emptyDay(today() as never), ordersPaid: 12, ordersShipped: 4, ordersShippedOnTime: 3 },
    ];
    reader.sellerCount = 9;
    const out = await new ViewMarketplaceOperationsKpis(gate, deps).execute(admin, {
      period: 'month',
    });
    expect(out.ok && out.value.current).toMatchObject({ ordersPaid: 12, onTimeRateBp: 7500 });
    expect(out.ok && out.value.sellersWithOrders).toBe(9);
    expect(
      JSON.stringify(out, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)),
    ).not.toMatch(/gmv/i);
  });

  it('refuses a seller session and anyone who is not a platform admin acting as themselves', async () => {
    for (const useCase of [
      new ViewMarketplaceFinanceKpis(gate, deps),
      new ViewMarketplaceOperationsKpis(gate, deps),
    ]) {
      const out = await useCase.execute(seller, { period: '7d' });
      expect(out.ok).toBe(false);
    }
    expect(reader.calls).toHaveLength(0);
  });
  it("refuses a customer session and reads nothing (acting-as is covered by isPlatformAdminActor's own spec)", async () => {
    const customer = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: id(0xc1),
        sessionId: id(0x10c1),
        sellerId: null,
      }),
    );
    for (const context of [customer]) {
      for (const useCase of [
        new ViewMarketplaceFinanceKpis(gate, deps),
        new ViewMarketplaceOperationsKpis(gate, deps),
      ]) {
        const out = await useCase.execute(context, { period: '7d' });
        expect(out.ok).toBe(false);
      }
    }
    expect(reader.calls).toHaveLength(0);
  });

  it('checks the money key itself: an admin with only the orders key reads operations, not finance', async () => {
    const ordersOnly = createUseCaseGate(markets, {
      check: (_context, declaration) =>
        Promise.resolve(
          JSON.stringify(declaration.rule).includes('ordering.order.view')
            ? { allowed: true as const }
            : { allowed: false as const, denial: { code: 'access.denied' as const } },
        ),
    });
    const finance = await new ViewMarketplaceFinanceKpis(ordersOnly, deps).execute(admin, {
      period: '7d',
    });
    expect(finance.ok).toBe(false);
    expect(reader.calls).toHaveLength(0);
    const operations = await new ViewMarketplaceOperationsKpis(ordersOnly, deps).execute(admin, {
      period: '7d',
    });
    expect(operations.ok).toBe(true);
  });
});

describe.each(TEST_MARKETS)('the top sellers read in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const zone = new RegistryMarketZone(markets);
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: id(0xa1),
      sessionId: id(0x10a1),
      sellerId: null,
    }),
  );
  const seller = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'seller',
      accountId: id(0xb1),
      sessionId: id(0x10b1),
      sellerId: id(0x5e11),
    }),
  );
  let reader: FakeReader;
  let deps: AdminKpiDependencies;

  beforeEach(() => {
    reader = new FakeReader();
    deps = {
      unitOfWork: {
        run: (_market: unknown, work: () => Promise<unknown>) => work(),
      } as unknown as AdminKpiDependencies['unitOfWork'],
      reader,
      zone,
      clock: new FixedClock(NOW),
    };
  });

  it('reads the current period only, in the Market currency, at most five, and derives the rates', async () => {
    reader.sellers = Array.from({ length: 7 }, (_, n) => ({
      sellerId: id(0x100 + n),
      ordersPaid: 10,
      goodsAmount: BigInt(1_000_000 - n),
      ordersShipped: 8,
      ordersShippedOnTime: 6,
      refundGoodsAmount: -10_000n,
    }));
    const out = await new ViewMarketplaceTopSellers(gate, deps).execute(admin, { period: '30d' });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(reader.topCalls).toEqual([
      { currency: zone.currencyOf(market), range: out.value.period.current, limit: 5 },
    ]);
    expect(out.value.rows).toHaveLength(5);
    expect(out.value.rows[0]).toMatchObject({
      gmvWithTax: 1_000_000n,
      ordersPaid: 10,
      onTimeRateBp: 7500,
      refundRateBp: 100,
    });
  });

  it('refuses a seller session without reading, and a missing money key', async () => {
    expect(
      (await new ViewMarketplaceTopSellers(gate, deps).execute(seller, { period: '7d' })).ok,
    ).toBe(false);
    const denied = createUseCaseGate(markets, {
      check: () =>
        Promise.resolve({ allowed: false as const, denial: { code: 'access.denied' as const } }),
    });
    expect(
      (await new ViewMarketplaceTopSellers(denied, deps).execute(admin, { period: '7d' })).ok,
    ).toBe(false);
    expect(reader.topCalls).toHaveLength(0);
  });

  it('is access.unavailable when the read fails', async () => {
    reader.topSellers = () => Promise.reject(new TypeError('boom'));
    const out = await new ViewMarketplaceTopSellers(gate, deps).execute(admin, { period: '7d' });
    expect(!out.ok && out.error.code).toBe('access.unavailable');
  });
});

describe.each(TEST_MARKETS)('the top categories read in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const zone = new RegistryMarketZone(markets);
  const actor = (population: 'admin' | 'seller') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(0xa1),
        sessionId: id(0x10a1),
        sellerId: population === 'seller' ? id(0x5e11) : null,
      }),
    );
  let reader: FakeReader;
  let deps: AdminKpiDependencies;

  beforeEach(() => {
    reader = new FakeReader();
    deps = {
      unitOfWork: {
        run: (_market: unknown, work: () => Promise<unknown>) => work(),
      } as unknown as AdminKpiDependencies['unitOfWork'],
      reader,
      zone,
      clock: new FixedClock(NOW),
    };
  });

  it('ranks the current period, in the Market currency, at most five, gross of refunds', async () => {
    reader.categories = Array.from({ length: 7 }, (_, n) => ({
      categoryId: id(0x200 + n),
      orders: 3,
      salesAmount: BigInt(100_000 - n),
      refundAmount: -5_000n,
    }));
    const out = await new ViewMarketplaceTopCategories(gate, deps).execute(actor('admin'), {
      period: '30d',
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(reader.categoryCalls).toEqual([
      { currency: zone.currencyOf(market), range: out.value.period.current, limit: 5 },
    ]);
    expect(out.value.rows).toHaveLength(5);
    expect(out.value.rows[0]).toMatchObject({ salesWithTax: 100_000n, orders: 3 });
  });

  it('compares each category with itself in the period before, and adds up the rest as other', async () => {
    const row = (n: number, salesAmount: bigint): CategoryTotals => ({
      categoryId: id(0x200 + n),
      orders: 3,
      salesAmount,
      refundAmount: 0n,
    });
    reader.categories = [row(1, 90_000n), row(2, 50_000n)];
    // The biggest category of the period before is not in the list now: it belongs to `other`.
    reader.previousCategories = [row(9, 400_000n), row(1, 60_000n)];
    const totals = new Map<string, bigint>();
    reader.sales = (from) => ({ salesAmount: totals.get(from) ?? 0n, orders: 0 });
    const view = () =>
      new ViewMarketplaceTopCategories(gate, deps).execute(actor('admin'), { period: '30d' });
    const plain = await view();
    if (!plain.ok) throw new Error('read failed');
    const { current, previous } = plain.value.period;
    // Nothing outside the rows in either period: no `other`.
    totals.set(current.from, 140_000n);
    totals.set(previous.from, 60_000n);
    const alone = await view();
    expect(alone.ok && alone.value.other).toBeNull();
    // A day rebuilt between two statements: a total below its own rows is no negative sale.
    totals.set(current.from, 139_000n);
    const rebuilt = await view();
    expect(rebuilt.ok && rebuilt.value.other).toBeNull();

    totals.set(current.from, 147_000n);
    totals.set(previous.from, 460_000n);
    reader.categorySalesCalls.length = 0;
    const out = await view();
    if (!out.ok) throw new Error('read failed');
    expect(reader.categorySalesCalls).toEqual([
      { currency: zone.currencyOf(market), range: previous, ids: [id(0x201), id(0x202)] },
    ]);
    expect(out.value.rows.map((r) => [r.salesWithTax, r.previousSalesWithTax])).toEqual([
      [90_000n, 60_000n],
      [50_000n, 0n],
    ]);
    expect(out.value.other).toEqual({ salesWithTax: 7_000n, previousSalesWithTax: 400_000n });
  });

  it('refuses a seller session and a missing money key without reading', async () => {
    expect(
      (
        await new ViewMarketplaceTopCategories(gate, deps).execute(actor('seller'), {
          period: '7d',
        })
      ).ok,
    ).toBe(false);
    const denied = createUseCaseGate(markets, {
      check: () =>
        Promise.resolve({ allowed: false as const, denial: { code: 'access.denied' as const } }),
    });
    expect(
      (
        await new ViewMarketplaceTopCategories(denied, deps).execute(actor('admin'), {
          period: '7d',
        })
      ).ok,
    ).toBe(false);
    expect(reader.categoryCalls).toHaveLength(0);
  });
});

// Analytics section, PR 1: the figures of the dashboard's highlights, each equal to its full card.
describe.each(TEST_MARKETS)('the one-figure reads of the highlights in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const zone = new RegistryMarketZone(markets);
  const person = (population: 'admin' | 'seller') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(0xa1),
        sessionId: id(0x10a1),
        sellerId: population === 'seller' ? id(0x5e11) : null,
      }),
    );
  const admin = person('admin');
  let reader: FakeReader;
  let units: number;
  let deps: AdminKpiDependencies;
  beforeEach(() => {
    reader = new FakeReader();
    units = 0;
    deps = {
      unitOfWork: {
        run: (_market: unknown, work: () => unknown, options: unknown) => {
          units += 1;
          expect(options).toEqual({ readOnly: true });
          return work();
        },
      } as never,
      reader,
      zone,
      clock: new FixedClock(NOW),
    };
  });

  it('has the on-time rate and the paid count of their cards, now and before', async () => {
    const operations = await new ViewMarketplaceOperationsKpis(gate, deps).execute(admin, {
      period: '7d',
    });
    if (!operations.ok) throw new Error('read failed');
    const { period } = operations.value;
    reader.rows = [
      { ...emptyDay(period.current.to), ordersShipped: 8, ordersShippedOnTime: 6 },
      { ...emptyDay(period.previous.to), ordersShipped: 10, ordersShippedOnTime: 9 },
    ];
    const card = await new ViewMarketplaceOperationsKpis(gate, deps).execute(admin, {
      period: '7d',
    });
    const out = await new ViewMarketplaceOnTimeRate(gate, deps).execute(admin, { period: '7d' });
    expect(out.ok && out.value).toMatchObject({
      period,
      highlight: {
        shipped: 8,
        rateBp: 7_500,
        previousRateBp: 9_000,
        change: { value: -1_500, direction: 'down', state: 'ok' },
      },
    });
    expect(out.ok && out.value.highlight.change).toEqual(card.ok && card.value.deltas.onTimeRateBp);

    reader.paid = (from) => (from === period.current.from ? 40 : 50);
    const paid = await new ViewMarketplacePaidOrders(gate, deps).execute(admin, { period: '7d' });
    const tz = zone.zoneOf(market);
    expect(paid.ok && paid.value.highlight).toEqual({
      current: { window: windowOf(period.current, tz), paid: 40 },
      previous: { window: windowOf(period.previous, tz), paid: 50 },
    });
  });

  it('counts the sellers with orders of both periods', async () => {
    const counts = [214, 200];
    reader.sellersWithOrders = () => Promise.resolve(counts.shift() ?? 0);
    const out = await new ViewMarketplaceActiveSellers(gate, deps).execute(admin, { period: '7d' });
    expect(out.ok && out.value.highlight).toEqual({
      sellers: 214,
      previousSellers: 200,
      change: { value: 700, direction: 'up', state: 'ok' },
    });
  });

  it('reads one category only, and compares it with itself before', async () => {
    const meat = id(0x61) as string;
    reader.categories = [
      { categoryId: meat, orders: 9, salesAmount: 30_000n, refundAmount: 0n },
      { categoryId: id(0x62), orders: 3, salesAmount: 20_000n, refundAmount: 0n },
    ];
    let first = '';
    const topCategories = reader.topCategories.bind(reader);
    reader.topCategories = (_market, currency, range, limit) => {
      first = range.from;
      return topCategories(_market, currency, range, limit);
    };
    reader.sales = (from, categoryId) => {
      if (categoryId !== null) {
        expect([from === first, categoryId]).toEqual([false, meat]);
        return { salesAmount: 10_000n, orders: 4 };
      }
      return from === first
        ? { salesAmount: 100_000n, orders: 30 }
        : { salesAmount: 50_000n, orders: 20 };
    };
    const out = await new ViewMarketplaceTopCategory(gate, deps).execute(admin, { period: '7d' });
    expect(out.ok && out.value.currency).toBe(zone.currencyOf(market));
    expect(out.ok && out.value.highlight).toEqual({
      status: 'available',
      categoryId: meat,
      salesWithTax: 30_000n,
      shareBp: 3_000,
      previousShareBp: 2_000,
      change: { value: 1_000, direction: 'up', state: 'ok' },
    });
    expect(reader.categoryCalls.map((call) => call.limit)).toEqual([1]);
  });

  it('answers not-enough-data for a period with no sale', async () => {
    const out = await new ViewMarketplaceTopCategory(gate, deps).execute(admin, { period: '7d' });
    expect(out.ok && out.value.highlight).toEqual({
      status: 'not-enough-data',
      orders: 0,
      minimum: 5,
    });
  });

  it('refuses a seller before any read, a future range, and answers a failure by its class only', async () => {
    const views = [
      new ViewMarketplaceOnTimeRate(gate, deps),
      new ViewMarketplaceActiveSellers(gate, deps),
      new ViewMarketplaceTopCategory(gate, deps),
      new ViewMarketplacePaidOrders(gate, deps),
    ];
    for (const view of views) {
      expect(await view.execute(person('seller'), { period: '7d' })).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(
        await view.execute(admin, { period: { from: '2026-11-20', to: '2027-01-01' } as never }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    }
    expect(units).toBe(0);
    const warnings = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      reader.paidSellerOrders = () => Promise.reject(new TypeError('secret text'));
      expect(
        await new ViewMarketplacePaidOrders(gate, deps).execute(admin, { period: '7d' }),
      ).toEqual({ ok: false, error: { code: 'access.unavailable' } });
      expect(warnings.mock.calls.map(([entry]) => entry as unknown)).toEqual([
        {
          msg: 'reporting.highlight.read-failed',
          highlight: 'paid-orders',
          thrown: 'TypeError',
          marketId: market.marketId,
          correlationId: admin.correlationId,
        },
      ]);
    } finally {
      warnings.mockRestore();
    }
  });
});
