import { err, money, ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import type { NetRevenueKpiDependencies } from '../../src/modules/reporting/application/net-revenue-kpi-flow';
import { DeliveryCostRecorder } from '../../src/modules/reporting/application/delivery-cost-recorder';
import {
  OrderNetRevenueRecorder,
  PlatformCreditRecorder,
} from '../../src/modules/reporting/application/order-net-revenue-recorder';
import type { MarketDay } from '../../src/modules/reporting/domain/facts';
import { ViewMarketplaceCommission } from '../../src/modules/reporting/application/use-cases/view-marketplace-commission.use-case';
import { ViewMarketplaceNetRevenueBreakdown } from '../../src/modules/reporting/application/use-cases/view-marketplace-net-revenue-breakdown.use-case';
import { PrismaDeliveryCostStore } from '../../src/modules/reporting/infrastructure/prisma-delivery-cost-store';
import { PrismaNetRevenueKpiReader } from '../../src/modules/reporting/infrastructure/prisma-net-revenue-kpi-reader';
import {
  PrismaOrderNetRevenueStore,
  PrismaPlatformCreditStore,
} from '../../src/modules/reporting/infrastructure/prisma-order-net-revenue-store';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { openGate } from '../support/system-only-denial';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { feeChargeOf } from '../support/fee-charge';

// The net revenue figure on PostgreSQL (net revenue, PR 3.1), for both Market fixtures, as the
// application role: rows written by the recorders the event worker uses, read back through the two
// use cases. Nothing shows before the Market's four histories have ended, and nothing of another
// Market, currency or day is in a sum. The rule is in domain/net-revenue-figure.spec.ts.

const ZONES: Record<string, string> = { AU: 'Australia/Brisbane', ZZ: 'Asia/Tokyo' };
const CURRENCIES: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
// Years of its own, one for each Market: the database is shared with the other specs.
const YEARS: Record<string, number> = { AU: 2038, ZZ: 2040 };
const KINDS = ['net-revenue', 'referral-credits', 'admin-credits', 'points-credits'] as const;

describe.each(TEST_MARKETS)('the net revenue figure in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = CURRENCIES[code] as string;
  const year = YEARS[code] as number;
  const NOW = Temporal.Instant.from(`${year}-05-10T02:00:00Z`);
  const clock = new FixedClock(NOW);
  const ids = new UuidV7IdGenerator(clock);
  const zone = {
    zoneOf: (target: MarketContext) => ZONES[target.marketId] as string,
    currencyOf: (target: MarketContext) => CURRENCIES[target.marketId] as string,
  };
  /** Just after midnight on the day in the Market: still the day before in UTC. */
  const at = (day: string) =>
    Temporal.PlainDateTime.from(`${year}-${day}T00:30`)
      .toZonedDateTime(zone.zoneOf(market))
      .toInstant();
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
  );
  let db: Persistence;
  let orders: OrderNetRevenueRecorder;
  let deliveries: DeliveryCostRecorder;
  let credits: PlatformCreditRecorder;
  let deps: NetRevenueKpiDependencies;

  const within = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
    const done = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!done.ok) throw new Error('unit failed');
    return done.value;
  };

  /**
   * One order of 100.00 without GST and a card fee of 2.00, delivered by a courier for 1.00 less than
   * the buyer paid. Its ledger rows say no commission (0), so reporting's own rows agree without any.
   */
  const order = async (
    day: string,
    over: { fee?: 'waiting' | 'unreadable'; estimate?: boolean; target?: MarketContext } = {},
  ) => {
    const target = over.target ?? market;
    const own = zone.currencyOf(target);
    const orderId = ids.next<'Order'>();
    const sellerOrderId = ids.next<'SellerOrder'>();
    const base = { orderId, currency: own, paidAt: at(day) };
    await within(async () => {
      await orders.record(target, [
        {
          goods: {
            value: {
              ...base,
              sellerOrders: [
                {
                  sellerOrderId,
                  ledgerState: 'recorded',
                  courier: true,
                  lines: [
                    {
                      orderLineId: ids.next<'OrderLine'>(),
                      goods: { amount: 11_000n, tax: 1_000n },
                      taxInclusive: code === 'AU',
                      platformDiscount: 300n,
                    },
                  ],
                },
              ],
              refunds: [],
              refundSales: [],
              ledgerCommission: 0n,
            },
            readAt: NOW,
          },
          cashback: { value: [], readAt: NOW },
          fees: {
            value: over.fee
              ? { state: over.fee, charges: [] }
              : { state: 'read', charges: [feeChargeOf(200n, own)] },
            readAt: NOW,
          },
          disputes: { value: { disputes: [], ledger: [] }, readAt: NOW },
        },
      ]);
      await deliveries.record(target, [
        {
          source: {
            ...base,
            sellerOrderId,
            sellerId: ids.next<'Seller'>(),
            deliveryMethod: 'instant',
            deliveryState: null,
            stage: 'shipped',
            closed: false,
            courierBooked: true,
            attention: null,
            quote: { fleet: 'uber_direct', amount: 1_100n, margin: 100n },
            price: 1_200n,
            discount: 0n,
            freeDeliveryReason: null,
            refunded: 0n,
            booking: { fleet: 'uber_direct', progress: 'booked' },
            fallback: null,
            fees: null,
            // Billed at the same price, or still to be billed.
            invoiced:
              over.estimate === true
                ? null
                : {
                    price: money(1_100n, own),
                    cancelBilled: false,
                    other: money(0n, own),
                    disputed: { charges: 0, amount: money(0n, own) },
                  },
            charged: null,
            creditedByMistake: null,
          },
          readAt: NOW,
        },
      ]);
    }, target);
  };

  const credit = (day: string, amount: bigint, takenBack = 0n, target = market) =>
    within(
      () =>
        credits.record(target, [
          {
            value: {
              source: 'wallet',
              creditId: ids.next<'WalletCredit'>(),
              kind: 'admin-credit',
              currency: zone.currencyOf(target),
              givenAt: at(day),
              amount,
              takenBack,
            },
            readAt: NOW,
          },
        ]),
      target,
    );

  const finish = (kind: string, finishedAt: Temporal.Instant | null, target = market) => {
    const now = new Date(NOW.epochMilliseconds);
    const values = {
      failedFacts: 0,
      updatedAt: now,
      finishedAt: finishedAt === null ? null : new Date(finishedAt.epochMilliseconds),
    };
    return within(async () => {
      const rows = db.service.tx(target).reportingBackfillProgress;
      const { count } = await rows.updateMany({
        where: { marketId: target.marketId, kind },
        data: values,
      });
      if (count > 0) return;
      await rows.create({
        data: {
          marketId: target.marketId,
          tenantId: target.tenantId,
          kind,
          until: now,
          pages: 1,
          startedAt: now,
          ...values,
        },
      });
    }, target);
  };

  const period = { from: `${year}-05-02`, to: `${year}-05-03` };
  const breakdown = async () => {
    const out = await new ViewMarketplaceNetRevenueBreakdown(openGate(), deps).execute(admin, {
      period: period as never,
    });
    if (!out.ok) throw new Error(out.error.code);
    return out.value;
  };
  const commission = async () => {
    const out = await new ViewMarketplaceCommission(openGate(), deps).execute(admin, {
      period: period as never,
    });
    if (!out.ok) throw new Error(out.error.code);
    return out.value;
  };

  beforeAll(async () => {
    db = createPersistence();
    const now = () => NOW;
    orders = new OrderNetRevenueRecorder({
      store: new PrismaOrderNetRevenueStore(db.service, now),
      zone,
    });
    deliveries = new DeliveryCostRecorder({
      store: new PrismaDeliveryCostStore(db.service, now),
      zone,
      orders,
    });
    credits = new PlatformCreditRecorder({
      store: new PrismaPlatformCreditStore(db.service, now),
      zone,
    });
    // The readiness of the ledger has its own database tests: here a week has matched.
    const week = Array.from({ length: 7 }, (_, n) => ({
      sellerOrderId: `so-${n}`,
      day: `${year}-05-0${n + 3}` as MarketDay,
    }));
    deps = {
      unitOfWork: db.unitOfWork,
      reader: new PrismaNetRevenueKpiReader(db.service),
      ledger: {
        matchFacts: () => Promise.resolve({ paid: week, commission: week, knownUnpaid: new Set() }),
        backfillState: () => Promise.resolve({ finished: true, failedFacts: 0 }),
      },
      zone,
      clock,
      accountFees: {
        accountFeeTotal: () => Promise.resolve(err({ code: 'access.unavailable' })),
      },
    };
    // The range: eight counted orders, three of them with an estimated courier cost.
    for (let n = 0; n < 8; n += 1) await order(n < 4 ? '05-02' : '05-03', { estimate: n < 3 });
    // Left out: one waiting (its courier cost is an estimate too) and one unknown for good.
    await order('05-02', { fee: 'waiting', estimate: true });
    await order('05-03', { fee: 'unreadable' });
    await credit('05-03', 1_000n, 400n);
    // The days on both sides, and another Market on the same days.
    await order('05-01', { estimate: true });
    await order('05-04', { estimate: true });
    await credit('05-01', 50n);
    await credit('05-04', 7_777n);
    await order('05-02', { estimate: true, target: other });
    await credit('05-02', 9_999n, 0n, other);
  }, 60_000);
  afterAll(() => db.close());

  it('shows no amount until all four histories of the Market have ended', async () => {
    const missing = {
      'net-revenue': 7,
      'referral-credits': 1,
      'admin-credits': 1,
      'points-credits': 1,
    };
    // The other Market's histories say nothing about this one's.
    for (const kind of KINDS) await finish(kind, NOW, other);
    for (const kind of KINDS) await finish(kind, null);
    const none = await breakdown();
    expect(none.current).toMatchObject({
      figure: { status: 'withheld', reason: 'history-not-loaded' },
      coverage: { orders: 10, counted: 8 },
    });
    for (const open of KINDS) {
      for (const kind of KINDS) await finish(kind, kind === open ? null : NOW);
      const { current, estimatedDeliveries } = await breakdown();
      if (current.figure.status !== 'withheld') throw new Error(`shown without ${open}`);
      expect(current.figure.reason).toBe('history-not-loaded');
      expect(current.figure.missing).toHaveLength(missing[open]);
      expect(estimatedDeliveries).toBeNull();
      expect((await commission()).current.figure).toEqual({
        status: 'withheld',
        reason: 'history-not-loaded',
      });
    }
  });

  it('adds up the counted orders and the credits of the Market’s days, and nothing else', async () => {
    for (const kind of KINDS) await finish(kind, NOW);
    const answer = await breakdown();
    // Eight times 1.00 of delivery less 3.00 of discount and 2.00 of card fee, less 6.00 of credit.
    expect(answer).toMatchObject({
      currency,
      current: {
        figure: {
          status: 'complete',
          total: -3_800n,
          parts: {
            commission: 0n,
            deliveryResult: 800n,
            platformDiscounts: 2_400n,
            cashbackAndCredits: 600n,
            platformRefunds: 0n,
            fees: 1_600n,
            lostDisputes: 0n,
          },
          creditsWithoutOrder: 600n,
          gmv: 80_000n,
          takeRateBp: -475,
        },
        coverage: {
          orders: 10,
          counted: 8,
          leftOut: { waiting: 1, disputed: 0, unknown: 1, notRecorded: 0 },
        },
      },
      previous: { figure: { total: -450n }, coverage: { orders: 1, counted: 1 } },
      // Not the estimate of the order that waits.
      estimatedDeliveries: 3,
    });
    expect((await commission()).current).toEqual({
      figure: { status: 'complete', amount: 0n },
      orders: 10,
      known: 10,
    });
  });

  it('withholds the amount once the sales facts know of more goods than were read', async () => {
    const sales = (goodsAmount: bigint) =>
      within(() =>
        db.service.tx(market).reportingDailySellerSales.create({
          data: {
            marketId: market.marketId,
            tenantId: market.tenantId,
            marketDay: new Date(`${year}-05-02T00:00:00Z`),
            sellerId: ids.next<'Seller'>(),
            currency,
            ordersPaid: 1,
            goodsAmount,
            goodsTaxAmount: 10_000n,
            units: 1,
            shippingAmount: 0n,
            shippingTaxAmount: 0n,
            ordersCancelled: 0,
            ordersShipped: 0,
            ordersShippedOnTime: 0,
            ordersDelivered: 0,
            refunds: 0,
            refundGoodsAmount: 0n,
            refundGoodsTaxAmount: 0n,
            refundShippingAmount: 0n,
            refundShippingTaxAmount: 0n,
            refreshedAt: new Date(NOW.epochMilliseconds),
          },
        }),
      );
    await sales(110_000n);
    expect((await breakdown()).current.figure.status).toBe('complete');
    await sales(10_001n);
    expect((await breakdown()).current.figure).toEqual({
      status: 'withheld',
      reason: 'too-few-orders',
      missing: [],
    });
  });
});
