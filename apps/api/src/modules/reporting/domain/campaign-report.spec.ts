import { Temporal } from '@mondapac/shared-kernel';
import {
  campaignMarginOf,
  campaignOrdersOf,
  campaignResultsOf,
  type CampaignDiscountUse,
  type CampaignNetGroup,
  type CampaignOrderSource,
  type CampaignSellerOrder,
} from './campaign-report';
import type { LedgerReadiness } from './ledger';

const at = (text: string) => Temporal.Instant.from(text);
const TIME = { startsAt: at('2026-12-01T00:00:00Z'), endsAt: at('2026-12-10T00:00:00Z') };
const DURING = at('2026-12-05T00:00:00Z');
const LINK: CampaignOrderSource = { kind: 'link', id: 'bio' };
const PARTNER: CampaignOrderSource = { kind: 'partner', id: 'cook' };

const use = (orderId: string, over: Partial<CampaignDiscountUse> = {}): CampaignDiscountUse => ({
  orderId,
  sellerOrderId: `${orderId}-1`,
  confirmedAt: DURING,
  released: false,
  platformShare: 100n,
  sellerShare: 50n,
  ...over,
});
const sold = (orderId: string, over: Partial<CampaignSellerOrder> = {}): CampaignSellerOrder => ({
  orderId,
  sellerOrderId: `${orderId}-1`,
  goods: 1_000n,
  refundedGoods: 0n,
  cancelled: false,
  buyerFirstOrder: false,
  ...over,
});
const many = (count: number, prefix = 'o') =>
  Array.from({ length: count }, (_, n) => `${prefix}${n}`);
const sourced = (ids: readonly string[], source: CampaignOrderSource) =>
  new Map(ids.map((id) => [id, source]));
const figuresOf = (results: ReturnType<typeof campaignResultsOf>) => {
  if (results.figures.status !== 'available') throw new Error('no figures');
  return results.figures;
};

describe('the orders of a campaign', () => {
  it('are the sourced ones and those with a discount of it while it ran, each once', () => {
    const uses = [
      use('both'),
      use('start', { confirmedAt: TIME.startsAt }),
      use('end', { confirmedAt: TIME.endsAt }),
      use('before', { confirmedAt: at('2026-11-30T23:59:59Z') }),
      // The link's order was paid after the end: its discount is still the campaign's cost.
      use('late', { confirmedAt: at('2026-12-12T00:00:00Z') }),
    ];
    const orders = campaignOrdersOf(TIME, sourced(['both', 'late', 'plain'], LINK), uses);
    expect(orders.orderIds).toEqual(['both', 'late', 'plain', 'start']);
    expect(orders.uses.map((one) => one.orderId)).toEqual(['both', 'start', 'late']);
  });
});

describe('the results of a campaign', () => {
  const resultsOf = (
    sources: ReadonlyMap<string, CampaignOrderSource>,
    uses: readonly CampaignDiscountUse[],
    sellerOrders: readonly CampaignSellerOrder[],
  ) => campaignResultsOf(campaignOrdersOf(TIME, sources, uses), sellerOrders);

  it('takes every seller order of a sourced order, and only the discounted one otherwise', () => {
    const ids = many(4, 'link');
    const sellerOrders = [...ids, 'code'].flatMap((id) => [
      sold(id),
      sold(id, { sellerOrderId: `${id}-2`, goods: 500n }),
    ]);
    const results = resultsOf(sourced(ids, LINK), [use('code')], sellerOrders);
    expect(results.orders).toBe(5);
    expect(figuresOf(results)).toMatchObject({
      sales: 4n * 1_500n + 1_000n,
      averageOrder: 1_400n,
      salesIncomplete: false,
      cost: { platform: 100n, sellers: 50n },
    });
  });

  it('leaves out unpaid, cancelled and fully refunded orders, but keeps their open cost', () => {
    const ids = many(5);
    const results = resultsOf(
      sourced([...ids, 'unpaid'], LINK),
      [use('gone', { released: true }), use('back'), use('o0')],
      [
        ...ids.map((id) => sold(id)),
        sold('gone', { cancelled: true }),
        sold('back', { refundedGoods: 1_000n }),
      ],
    );
    expect(results).toMatchObject({
      orders: 5,
      leftOut: { cancelled: 1, refunded: 1, waiting: 1 },
    });
    // The cancelled order gave its discount back, the refund did not.
    expect(figuresOf(results)).toMatchObject({
      sales: 5_000n,
      cost: { platform: 200n, sellers: 100n },
    });
  });

  it('takes refunded goods off the sales, and never calls a free order refunded', () => {
    const results = resultsOf(
      sourced(many(5), LINK),
      [],
      [
        sold('o0', { goods: 0n }),
        sold('o1', { refundedGoods: 400n }),
        ...many(5)
          .slice(2)
          .map((id) => sold(id)),
      ],
    );
    expect(results.leftOut.refunded).toBe(0);
    expect(figuresOf(results).sales).toBe(3_600n);
  });

  it('splits by what brought the order and holds 1 to 4 back', () => {
    const links = many(6, 'l');
    const partners = many(2, 'p');
    const all = [...links, ...partners];
    const results = resultsOf(
      new Map([...sourced(links, LINK), ...sourced(partners, PARTNER)]),
      [],
      all.map((id) => sold(id)),
    );
    expect(results.bySource).toEqual({ links: 6, partners: null, discountOnly: 0 });
    expect(results.sources).toEqual([
      { ...LINK, orders: 6, sales: 6_000n },
      { ...PARTNER, orders: null, sales: null },
    ]);
  });

  it('shows no amount under five orders', () => {
    const results = resultsOf(
      sourced(many(4), LINK),
      [],
      many(4).map((id) => sold(id)),
    );
    expect(results.figures).toEqual({ status: 'not-enough-data', minimum: 5 });
  });

  it('says so when the seller order of a discount is not known', () => {
    const ids = many(6);
    const uses = ids.map((id) => use(id, id === 'o0' ? { sellerOrderId: null } : {}));
    const figures = figuresOf(
      resultsOf(
        new Map(),
        uses,
        ids.map((id) => sold(id)),
      ),
    );
    expect(figures).toMatchObject({ sales: 5_000n, salesIncomplete: true });
  });

  it('counts buyers once an order, and holds both back when one is 1 to 4', () => {
    const ids = many(13);
    const buyers = (firsts: number, unknown: number) => {
      const rows = ids.map((id, n) =>
        sold(id, {
          buyerFirstOrder: n < firsts ? true : n < firsts + unknown ? null : false,
        }),
      );
      return figuresOf(resultsOf(sourced(ids, LINK), [], rows)).buyers;
    };
    expect(buyers(5, 3)).toEqual({
      status: 'available',
      newBuyers: 5,
      repeatOrders: 5,
      unknownOrders: 3,
    });
    expect(buyers(0, 0)).toMatchObject({ newBuyers: 0, repeatOrders: 13 });
    expect(buyers(4, 0)).toEqual({ status: 'not-enough-data', minimum: 5 });
    expect(buyers(5, 6)).toEqual({ status: 'not-enough-data', minimum: 5 });
  });
});

describe('what a campaign left for Mondapac', () => {
  const READ = { orders: { finished: true, failedFacts: 0 } };
  const counted = (orders: number, net: bigint): CampaignNetGroup => ({
    status: 'counted',
    orders,
    gmv: BigInt(orders) * 1_000n,
    net,
  });
  const waiting = (orders: number, gmv = 0n): CampaignNetGroup => ({
    status: 'waiting',
    orders,
    gmv,
    net: 0n,
  });
  const marginOf = (
    groups: readonly CampaignNetGroup[],
    history: Parameters<typeof campaignMarginOf>[1] = READ,
    readiness: Pick<LedgerReadiness, 'ready'> = { ready: true },
  ) => campaignMarginOf(groups, history, readiness as LedgerReadiness);

  it('adds up the counted orders and rounds the same on both sides of zero', () => {
    expect(marginOf([counted(8, 20n), waiting(1, 900n)])).toMatchObject({
      status: 'complete',
      net: 20n,
      perOrder: 3n,
      coverage: { orders: 9, counted: 8 },
    });
    expect(marginOf([counted(8, -20n)])).toMatchObject({ net: -20n, perOrder: -3n });
  });

  it('is withheld until the orders’ history is read, and never waits for the credits’', () => {
    expect(marginOf([counted(8, 20n)], { orders: { finished: false, failedFacts: 0 } })).toEqual(
      expect.objectContaining({ status: 'withheld', reason: 'history-not-loaded' }),
    );
  });

  it('is withheld when too many orders wait, and says so under five orders', () => {
    expect(marginOf([counted(7, 20n), waiting(3)])).toMatchObject({
      status: 'withheld',
      reason: 'too-few-orders',
    });
    expect(marginOf([counted(4, 20n)])).toMatchObject({ status: 'not-enough-data', minimum: 5 });
    expect(marginOf([])).toMatchObject({ status: 'not-enough-data' });
  });
});
