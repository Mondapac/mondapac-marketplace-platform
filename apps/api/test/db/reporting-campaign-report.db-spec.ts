import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import type { CampaignForReport, CampaignForReportFailure } from '../../src/modules/marketing';
import { OrderNetRevenueRecorder } from '../../src/modules/reporting/application/order-net-revenue-recorder';
import {
  ViewCampaignMargin,
  type CampaignMarginDependencies,
} from '../../src/modules/reporting/application/use-cases/view-campaign-margin.use-case';
import { ViewCampaignResults } from '../../src/modules/reporting/application/use-cases/view-campaign-results.use-case';
import type { MarketDay } from '../../src/modules/reporting/domain/facts';
import { PrismaCampaignReportReader } from '../../src/modules/reporting/infrastructure/prisma-campaign-report-reader';
import { PrismaOrderNetRevenueStore } from '../../src/modules/reporting/infrastructure/prisma-order-net-revenue-store';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { openGate } from '../support/system-only-denial';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// The report of one campaign on PostgreSQL (marketing plan PR 4.4), for both Market fixtures, as the
// application role: which rows of reporting the orders of a campaign reach, by Market, currency and
// time. What the rows add up to is in domain/campaign-report.spec.ts; what marketing answers is in
// marketing-campaign-links.db-spec.ts, so here a fake port gives it.

const ZONES: Record<string, string> = { AU: 'Australia/Brisbane', ZZ: 'Asia/Tokyo' };
const CURRENCIES: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
const at = (text: string) => Temporal.Instant.from(text);
const dateOf = (instant: Temporal.Instant) => new Date(instant.epochMilliseconds);
const NOW = at('2043-05-20T02:00:00Z');
const START = at('2043-05-01T00:00:00Z');
const DURING = at('2043-05-05T03:00:00Z');
const END = at('2043-05-08T00:00:00Z');

describe.each(TEST_MARKETS)('the report of a campaign in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = CURRENCIES[code] as string;
  const clock = new FixedClock(NOW);
  const ids = new UuidV7IdGenerator({ now: () => Temporal.Now.instant() });
  const zone = {
    zoneOf: (target: MarketContext) => ZONES[target.marketId] as string,
    currencyOf: (target: MarketContext) => CURRENCIES[target.marketId] as string,
  };
  const dayOf = (instant: Temporal.Instant) =>
    new Date(`${instant.toZonedDateTimeISO(zone.zoneOf(market)).toPlainDate().toString()}T00:00Z`);
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
  );
  const LINK = ids.next<'CampaignLink'>();
  let db: Persistence;
  let net: OrderNetRevenueRecorder;
  let deps: CampaignMarginDependencies;
  let answer: Result<CampaignForReport, CampaignForReportFailure>;
  let promotionId: Id<'Promotion'>;
  let read: { discounts: boolean; orders: boolean };

  const within = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
    const done = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!done.ok) throw new Error('unit failed');
    return done.value;
  };
  const campaign = (over: Partial<CampaignForReport> = {}) => {
    answer = ok({
      state: 'RUNNING',
      startsAt: START,
      endsAt: END,
      currency,
      countsLinks: true,
      promotionIds: [promotionId],
      orders: [],
      ...over,
    });
  };
  const byLink = (orderIds: readonly Id<'Order'>[], friendIfFirst = false) =>
    orderIds.map((orderId) => ({
      orderId,
      source: { kind: 'CAMPAIGN_LINK' as const, id: LINK },
      friendIfFirst,
    }));

  interface Placed {
    readonly paidAt?: Temporal.Instant;
    readonly refunded?: bigint;
    readonly cancelled?: boolean;
    readonly discount?: { readonly key: string; readonly returned?: bigint };
    readonly target?: MarketContext;
    readonly net?: boolean;
    /** Whether it was the buyer's first order; true when left out. */
    readonly first?: boolean | null;
  }
  /** A paid order of one seller: goods of 10,000 with tax, and maybe a refund, a discount, a net row. */
  const placed = async (over: Placed = {}): Promise<Id<'Order'>> => {
    const target = over.target ?? market;
    const own = zone.currencyOf(target);
    const orderId = ids.next<'Order'>();
    const sellerOrderId = ids.next<'SellerOrder'>();
    const sellerId = ids.next<'Seller'>();
    const paidAt = over.paidAt ?? DURING;
    const keys = { marketId: target.marketId, tenantId: target.tenantId, orderId, sellerOrderId };
    const stamps = { recordedAt: dateOf(NOW), updatedAt: dateOf(NOW) };
    await within(async () => {
      const tx = db.service.tx(target);
      await tx.reportingSellerOrder.create({
        data: {
          ...keys,
          ...stamps,
          sellerId,
          currency: own,
          goodsAmount: 10_000n,
          goodsTaxAmount: 900n,
          units: 1,
          shippingAmount: 500n,
          shippingTaxAmount: 0n,
          paidAt: dateOf(paidAt),
          paidDay: dayOf(paidAt),
          ...(over.cancelled === true && {
            cancelledAt: dateOf(paidAt),
            cancelledDay: dayOf(paidAt),
          }),
          buyerFirstOrder: over.first === undefined ? true : over.first,
          buyerFirstWithSeller: over.first === undefined ? true : over.first,
        },
      });
      if (over.refunded !== undefined) {
        await tx.reportingRefund.create({
          data: {
            ...keys,
            ...stamps,
            refundId: ids.next<'Refund'>(),
            sellerId,
            currency: own,
            // With the delivery price, which is no sale.
            amount: over.refunded + 500n,
            taxAmount: 0n,
            shippingAmount: 500n,
            shippingTaxAmount: 0n,
            refundedAt: dateOf(paidAt),
            refundDay: dayOf(paidAt),
          },
        });
      }
      if (over.discount !== undefined) {
        await tx.reportingDiscountUse.create({
          data: {
            ...keys,
            discountKey: over.discount.key,
            partId: sellerOrderId,
            sellerId,
            kind: 'promotion',
            currency: own,
            confirmedAt: dateOf(paidAt),
            confirmedDay: dayOf(paidAt),
            onDelivery: false,
            orderMark: 1,
            useMark: 1,
            amount: 900n,
            sellerShare: 300n,
            platformShare: 600n,
            salesAmount: 10_000n,
            released: false,
            returnedSellerShare: 0n,
            returnedPlatformShare: over.discount.returned ?? 0n,
            readAt: dateOf(NOW),
            recordedAt: dateOf(NOW),
          },
        });
      }
      if (over.net === true) {
        await net.record(target, [
          {
            goods: {
              value: {
                orderId,
                currency: own,
                paidAt,
                sellerOrders: [
                  {
                    sellerOrderId,
                    ledgerState: 'recorded',
                    courier: false,
                    lines: [
                      {
                        orderLineId: ids.next<'OrderLine'>(),
                        goods: { amount: 10_000n, tax: 900n },
                        taxInclusive: code === 'AU',
                        platformDiscount: 0n,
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
              value: { state: 'read', charges: [{ amount: 200n, currency: own }] },
              readAt: NOW,
            },
            disputes: { value: { disputes: [], ledger: [] }, readAt: NOW },
          },
        ]);
      }
    }, target);
    return orderId;
  };
  const several = async (count: number, over: Placed = {}) => {
    const made: Id<'Order'>[] = [];
    for (let n = 0; n < count; n += 1) made.push(await placed(over));
    return made;
  };
  const input = { campaignId: ids.next<'Campaign'>() };
  const results = async (context: CallContext = admin) => {
    const out = await new ViewCampaignResults(openGate(), deps).execute(context, input);
    return out.ok ? out.value.answer : out.error.code;
  };
  const margin = async () => {
    const out = await new ViewCampaignMargin(openGate(), deps).execute(admin, input);
    return out.ok ? out.value.answer : out.error.code;
  };

  beforeAll(() => {
    db = createPersistence();
    net = new OrderNetRevenueRecorder({
      store: new PrismaOrderNetRevenueStore(db.service, () => NOW),
      zone,
    });
    // The readiness of the ledger has its own database tests: here a week has matched.
    const week = Array.from({ length: 7 }, (_, n) => ({
      sellerOrderId: `so-${n}`,
      day: `2043-05-${n + 13}` as MarketDay,
    }));
    deps = {
      unitOfWork: db.unitOfWork,
      reader: new PrismaCampaignReportReader(db.service),
      // Both histories have one row in a Market, which other specs write too: they are said here.
      uses: { historyRead: () => Promise.resolve(read.discounts) },
      sources: { campaign: () => Promise.resolve(answer) },
      netRevenue: {
        history: () => {
          const done = { finished: true, failedFacts: 0 };
          return Promise.resolve({
            orders: { ...done, finished: read.orders },
            referralCredits: done,
            adminCredits: done,
          });
        },
      },
      ledger: {
        matchFacts: () => Promise.resolve({ paid: week, commission: week, knownUnpaid: new Set() }),
        backfillState: () => Promise.resolve({ finished: true, failedFacts: 0 }),
      },
      zone,
      clock,
    };
  });
  beforeEach(() => {
    promotionId = ids.next<'Promotion'>();
    read = { discounts: true, orders: true };
    campaign();
  });
  afterAll(() => db.close());

  it('adds the orders of its links to those that took its discounts, each once', async () => {
    const key = promotionId;
    const linked = await several(4);
    const both = await placed({ discount: { key, returned: 100n }, refunded: 2_000n });
    await placed({ discount: { key } });
    // None of these are the campaign's: another promotion, after the end, another Market.
    await placed({ discount: { key: ids.next<'Promotion'>() } });
    await placed({ discount: { key }, paidAt: END });
    await placed({ discount: { key }, target: other });
    const unpaid = ids.next<'Order'>();
    campaign({ orders: byLink([...linked, both, unpaid]) });
    expect(await results()).toEqual({
      orders: 6,
      leftOut: { cancelled: 0, refunded: 0, waiting: 1 },
      // One order beside five: the five are held back with it, or the rest would tell it.
      bySource: { links: null, partners: 0, discountOnly: null },
      sources: [{ kind: 'link', id: LINK, orders: null, sales: null }],
      figures: {
        status: 'available',
        sales: 58_000n,
        salesIncomplete: false,
        averageOrder: 9_667n,
        buyers: { status: 'available', newBuyers: 6, repeatOrders: 0, unknownOrders: 0 },
        cost: { platform: 1_100n, sellers: 600n },
      },
    });
  });

  it('gives a first order that a friend brought to the friend, not to the link', async () => {
    const key = promotionId;
    const plain = await several(5);
    const invited = [
      await placed({ net: true }),
      // A discount of the campaign keeps the order in it, as one of a discount only.
      await placed({ discount: { key } }),
      // Its discount was used after the end, when only a link made the order the campaign's.
      await placed({ discount: { key }, paidAt: END }),
    ];
    const later = [await placed({ first: false }), await placed({ first: null })];
    campaign({ orders: [...byLink(plain), ...byLink([...invited, ...later], true)] });
    expect(await results()).toMatchObject({
      orders: 8,
      leftOut: { cancelled: 0, refunded: 0, waiting: 0 },
      figures: { sales: 80_000n, cost: { platform: 600n, sellers: 300n } },
    });
    // Net revenue is of the same orders: the invited one with a net row is not among them.
    expect(await margin()).toMatchObject({ coverage: { orders: 8, counted: 0 } });
  });

  it('leaves out cancelled and refunded orders, and never reads another Market', async () => {
    const orders = [
      ...(await several(5)),
      await placed({ cancelled: true }),
      await placed({ refunded: 10_000n }),
      await placed({ target: other }),
    ];
    campaign({ orders: byLink(orders) });
    expect(await results()).toMatchObject({
      orders: 5,
      leftOut: { cancelled: 1, refunded: 1, waiting: 1 },
      figures: { sales: 50_000n },
    });
  });

  it('tells what the orders left, and withholds it while orders or the history wait', async () => {
    const orders = await several(5, { net: true });
    campaign({ orders: byLink(orders) });
    // Nothing earned, 2.00 of card fee an order.
    expect(await margin()).toMatchObject({
      status: 'complete',
      net: -1_000n,
      perOrder: -200n,
      coverage: { orders: 5, counted: 5 },
    });
    // Two orders without a net revenue row: 5 of 7 is under the share that must be known.
    campaign({ orders: byLink([...orders, ...(await several(2))]) });
    expect(await margin()).toMatchObject({
      status: 'withheld',
      reason: 'too-few-orders',
      coverage: { orders: 7, counted: 5, leftOut: { waiting: 2 } },
    });
    read.orders = false;
    expect(await margin()).toMatchObject({ status: 'withheld', reason: 'history-not-loaded' });
  });

  it('says why a campaign has no figures', async () => {
    for (const state of ['DRAFT', 'SCHEDULED'] as const) {
      campaign({ state });
      expect([await results(), await margin()]).toEqual(['not-started', 'not-started']);
    }
    campaign({ orders: null });
    expect(await results()).toBe('too-many-orders');
    read.discounts = false;
    campaign();
    expect([await results(), await margin()]).toEqual(['preparing', 'preparing']);
    read.discounts = true;
    expect(await results()).toMatchObject({ orders: 0, figures: { status: 'not-enough-data' } });
  });

  it('passes on what marketing refuses, and answers an admin acting as themselves only', async () => {
    answer = err({ code: 'marketing.not-found' });
    expect([await results(), await margin()]).toEqual([
      'marketing.not-found',
      'marketing.not-found',
    ]);
    campaign();
    const acting = {
      ...admin,
      actor: { ...admin.actor, actingAs: { accountId: ids.next<'Account'>() } },
    } as unknown as CallContext;
    for (const context of [acting, testCallContext(market, 'system')]) {
      expect(await results(context)).toBe('access.denied');
    }
  });
});
