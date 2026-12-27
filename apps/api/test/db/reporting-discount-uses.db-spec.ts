import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import type {
  OrderDiscountFacts,
  OrderingReportingFacade,
  SellerOrderDiscounts,
} from '../../src/modules/ordering';
import type { OrderDiscountUse, PromotionsReportingFacade } from '../../src/modules/promotions';
import {
  backfillDiscountUses,
  type DiscountUsesDependencies,
} from '../../src/modules/reporting/application/discount-uses-sync';
import type { MarketingReader } from '../../src/modules/reporting/application/ports/discount-use-store';
import { BackfillDiscountUses } from '../../src/modules/reporting/application/use-cases/backfill-discount-uses.use-case';
import { SyncDiscountUses } from '../../src/modules/reporting/application/use-cases/sync-discount-uses.use-case';
import { FactRecorder } from '../../src/modules/reporting/application/fact-recorder';
import { UNKNOWN_CATEGORY, type MarketDay } from '../../src/modules/reporting/domain/facts';
import { FacadeDiscountUseSources } from '../../src/modules/reporting/infrastructure/facade-discount-use-sources';
import { PrismaBackfillProgressStore } from '../../src/modules/reporting/infrastructure/prisma-backfill-progress-store';
import { PrismaDiscountUseStore } from '../../src/modules/reporting/infrastructure/prisma-discount-use-store';
import { PrismaFactStore } from '../../src/modules/reporting/infrastructure/prisma-fact-store';
import { PrismaMarketingReader } from '../../src/modules/reporting/infrastructure/prisma-marketing-reader';
import { PrismaRollupStore } from '../../src/modules/reporting/infrastructure/prisma-rollup-store';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { expectSystemOnly, openGate } from '../support/system-only-denial';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// Reporting's discount uses on PostgreSQL (marketing plan PR 0.8), for both Market fixtures, as the
// application role: the sync and the backfill write what promotions and ordering answer, a refund
// or a cancellation later changes only what was given back, an older read never replaces a newer
// one, and the sums behind Analytics > Marketing. The rule that splits a discount is in
// src/modules/reporting/domain/discount-use.spec.ts; here the owners are in memory, so a test can
// change what one of them says between two runs.

const ZONES: Record<string, string> = { AU: 'Australia/Brisbane', ZZ: 'Asia/Tokyo' };
const CURRENCIES: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
const NOW = Temporal.Instant.from('2033-05-10T02:00:00Z');
const NONE = { sellerShare: 0n, platformShare: 0n };

describe.each(TEST_MARKETS)('reporting discount uses in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = CURRENCIES[code] as string;
  const system = (target: MarketContext = market): CallContext => testCallContext(target, 'system');
  let clock: FixedClock;
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  const zone = {
    zoneOf: (target: MarketContext) => ZONES[target.marketId] as string,
    currencyOf: (target: MarketContext) => CURRENCIES[target.marketId] as string,
  };
  let db: Persistence;
  let deps: DiscountUsesDependencies;
  let reader: MarketingReader;
  let recorder: FactRecorder;

  // What the owners hold, by order id, and the order ids each list answers.
  const uses = new Map<string, OrderDiscountUse[]>();
  const facts = new Map<string, SellerOrderDiscounts[]>();
  const changed = { orders: [] as string[], refunds: [] as string[], history: [] as string[] };
  let failing = false;
  let windows: { from: Temporal.Instant | null; to: Temporal.Instant }[];

  const page = (all: readonly string[], after: string | null, limit: number) => {
    const rest = [...all].sort().filter((id) => after === null || id > after);
    const items = rest.slice(0, limit);
    return { items, next: rest.length > limit ? (items[items.length - 1] ?? null) : null };
  };
  type Page = { window: (typeof windows)[number]; after: string | null; limit: number };
  const promotions = {
    discountedOrders: (_context: CallContext, request: Page) => {
      windows.push(request.window);
      const all = request.window.from === null ? changed.history : changed.orders;
      const { items, next } = page(all, request.after, request.limit);
      return Promise.resolve(ok({ orderIds: items, next }));
    },
    discountUsesOfOrders: (_context: CallContext, request: { orderIds: readonly string[] }) =>
      Promise.resolve(
        failing
          ? err({ code: 'access.unavailable' })
          : ok(request.orderIds.flatMap((id) => uses.get(id) ?? [])),
      ),
  } as unknown as PromotionsReportingFacade;
  const ordering = {
    refundsSucceeded: (_context: CallContext, request: Page) =>
      Promise.resolve(ok(page(changed.refunds, request.after, request.limit))),
    // In these tests a refund has the id of its order.
    refundReportFacts: (_context: CallContext, request: { refundIds: readonly string[] }) =>
      Promise.resolve(ok(request.refundIds.map((orderId) => ({ orderId })))),
    orderDiscountFacts: (_context: CallContext, request: { orderIds: readonly string[] }) =>
      Promise.resolve(
        ok(
          request.orderIds.map((id): OrderDiscountFacts => ({
            orderId: id as Id<'Order'>,
            sellerOrders: facts.get(id) ?? [],
          })),
        ),
      ),
  } as unknown as OrderingReportingFacade;

  beforeAll(() => {
    db = createPersistence();
    const now = () => clock.now();
    reader = new PrismaMarketingReader(db.service);
    recorder = new FactRecorder({
      facts: new PrismaFactStore(db.service, now),
      rollups: new PrismaRollupStore(db.service, now),
      zone,
    });
    deps = {
      unitOfWork: db.unitOfWork,
      sources: new FacadeDiscountUseSources(promotions, ordering),
      store: new PrismaDiscountUseStore(db.service, now),
      progress: new PrismaBackfillProgressStore(db.service, now),
      zone,
      clock: { now },
    };
  });
  afterAll(() => db.close());
  beforeEach(() => {
    clock = new FixedClock(NOW);
    uses.clear();
    facts.clear();
    Object.assign(changed, { orders: [], refunds: [], history: [] });
    failing = false;
    windows = [];
  });

  interface Taken {
    readonly key?: string;
    readonly kind?: OrderDiscountUse['kind'];
    readonly platform?: bigint;
    readonly seller?: bigint;
    readonly known?: boolean;
  }
  /** An order of one seller, or two, paid at `paidAt`, with the discounts on the first seller's goods. */
  const placed = (paidAt: string, taken: readonly Taken[], sellers = 1) => {
    const orderId = ids.next<'Order'>();
    const parts = Array.from({ length: sellers }, () => ({
      sellerOrderId: ids.next<'SellerOrder'>(),
      sellerId: ids.next<'Seller'>(),
      goodsAmount: 10_000n,
      discount: NONE,
      returned: NONE,
    }));
    const own = taken.map((one): OrderDiscountUse => {
      const kind = one.kind ?? 'PROMOTION';
      const shares = { sellerShare: one.seller ?? 0n, platformShare: one.platform ?? 0n };
      const amount = shares.sellerShare + shares.platformShare;
      const onDelivery = kind === 'FREE_SHIPPING';
      return {
        orderId,
        key: one.key ?? ids.next<'Promotion'>(),
        kind,
        ownerSellerId: null,
        onDelivery,
        currency,
        amount,
        ...shares,
        confirmedAt: Temporal.Instant.from(paidAt),
        released: false,
        sellers:
          one.known === false
            ? null
            : [{ sellerId: parts[0]!.sellerId, onDelivery, amount, ...shares }],
      };
    });
    uses.set(orderId, own);
    const sum = (key: 'sellerShare' | 'platformShare') =>
      own.reduce((total, use) => (use.onDelivery ? total : total + use[key]), 0n);
    parts[0] = {
      ...parts[0]!,
      discount: { sellerShare: sum('sellerShare'), platformShare: sum('platformShare') },
    };
    facts.set(orderId, parts);
    return { orderId, sellerOrderId: parts[0].sellerOrderId, sellerId: parts[0].sellerId };
  };
  const refund = (orderId: string, returned: SellerOrderDiscounts['returned']) => {
    const [first, ...rest] = facts.get(orderId)!;
    facts.set(orderId, [{ ...first!, returned }, ...rest]);
  };
  const cancel = (orderId: string) =>
    uses.set(
      orderId,
      uses.get(orderId)!.map((use) => ({ ...use, released: true })),
    );
  const sync = (span: 'recent' | 'week' = 'recent') =>
    new SyncDiscountUses(openGate(), deps).execute(system(), { span, job: 'test' });

  const reading = async <T>(work: () => Promise<T>, target: MarketContext = market): Promise<T> => {
    const read = await db.unitOfWork.run(target, async () => ok(await work()), { readOnly: true });
    if (!read.ok) throw new Error('unit failed');
    return read.value;
  };
  const rowsOf = (orderId: string, target: MarketContext = market) =>
    reading(
      () =>
        db.service.tx(target).reportingDiscountUse.findMany({
          where: { marketId: target.marketId, orderId },
          orderBy: { discountKey: 'asc' },
        }),
      target,
    );
  const range = (from: string, to: string) => ({ from: from as MarketDay, to: to as MarketDay });

  it('records a paid order on its Market day, then its refund, then its cancellation', async () => {
    // 1 May in both zones, still 30 April in UTC.
    const o = placed('2033-04-30T15:30:00Z', [{ platform: 600n, seller: 300n }]);
    changed.orders = [o.orderId];
    expect(await sync()).toEqual(ok({ orders: 1, failedFacts: 0 }));
    expect(windows).toEqual([{ from: NOW.subtract({ hours: 3 }), to: NOW }]);
    const at = new Date(NOW.epochMilliseconds);
    const first = {
      marketId: market.marketId,
      tenantId: market.tenantId,
      discountKey: uses.get(o.orderId)![0]!.key,
      partId: o.sellerOrderId,
      orderId: o.orderId,
      sellerOrderId: o.sellerOrderId,
      sellerId: o.sellerId,
      kind: 'promotion',
      currency,
      confirmedAt: new Date('2033-04-30T15:30:00Z'),
      confirmedDay: new Date('2033-05-01T00:00:00Z'),
      onDelivery: false,
      orderMark: 1,
      useMark: 1,
      amount: 900n,
      sellerShare: 300n,
      platformShare: 600n,
      salesAmount: 10_000n,
      released: false,
      returnedSellerShare: 0n,
      returnedPlatformShare: 0n,
      readAt: at,
      recordedAt: at,
    };
    expect(await rowsOf(o.orderId)).toEqual([first]);
    // Repeating it changes nothing, and the other Market has no such row.
    clock.advance(Temporal.Duration.from({ minutes: 5 }));
    expect(await sync()).toEqual(ok({ orders: 1, failedFacts: 0 }));
    expect(await rowsOf(o.orderId)).toEqual([first]);
    expect(await rowsOf(o.orderId, other)).toEqual([]);

    Object.assign(changed, { orders: [], refunds: [o.orderId] });
    refund(o.orderId, { sellerShare: 100n, platformShare: 200n });
    await sync();
    const later = new Date(clock.now().epochMilliseconds);
    const refunded = { returnedSellerShare: 100n, returnedPlatformShare: 200n, readAt: later };
    expect(await rowsOf(o.orderId)).toEqual([{ ...first, ...refunded }]);

    // Cancelled: the whole discount is given back once, not again with the refund.
    clock.advance(Temporal.Duration.from({ minutes: 5 }));
    Object.assign(changed, { orders: [o.orderId], refunds: [] });
    cancel(o.orderId);
    await sync();
    expect(await rowsOf(o.orderId)).toMatchObject([
      { released: true, returnedSellerShare: 0n, returnedPlatformShare: 0n },
    ]);
  });

  it('never lets an older read replace a newer one', async () => {
    const o = placed('2033-05-02T03:00:00Z', [{ platform: 500n }]);
    changed.orders = [o.orderId];
    refund(o.orderId, { sellerShare: 0n, platformShare: 500n });
    await sync();
    clock = new FixedClock(NOW.subtract({ minutes: 1 }));
    refund(o.orderId, NONE);
    await sync();
    expect(await rowsOf(o.orderId)).toMatchObject([{ returnedPlatformShare: 500n }]);
  });

  it('passes over an order that cannot be right and still writes the others', async () => {
    const [good, changedMoney, misfit] = [500n, 500n, 500n].map((platform) =>
      placed('2033-05-02T04:00:00Z', [{ platform }]),
    );
    changed.orders = [changedMoney!.orderId];
    await sync();
    // The stored discount never changes; a part of a seller who is not in the order is refused.
    uses.set(changedMoney!.orderId, [
      { ...uses.get(changedMoney!.orderId)![0]!, amount: 700n, platformShare: 700n, sellers: null },
    ]);
    facts.set(misfit!.orderId, []);
    changed.orders = [good, changedMoney, misfit].map((o) => o!.orderId);
    expect(await sync('week')).toEqual(ok({ orders: 1, failedFacts: 2 }));
    expect(windows[windows.length - 1]?.from).toEqual(NOW.subtract({ hours: 24 * 7 }));
    expect(await rowsOf(good!.orderId)).toHaveLength(1);
    expect(await rowsOf(changedMoney!.orderId)).toMatchObject([{ amount: 500n }]);
    expect(await rowsOf(misfit!.orderId)).toEqual([]);

    failing = true;
    expect(await sync()).toMatchObject({ ok: false });
  });

  it('reads the older orders page by page, and says the history is in only at the end', async () => {
    const older = Array.from({ length: 101 }, () =>
      placed('2033-05-03T03:00:00Z', [{ platform: 10n }]),
    );
    changed.history = older.map((o) => o.orderId);
    const historyRead = () => reading(() => reader.historyRead(market));
    const run = (maxPages: number) =>
      backfillDiscountUses(deps, system(), { maxPages, budgetMs: 60_000 });
    expect(await historyRead()).toBe(false);
    failing = true;
    expect(await run(1)).toMatchObject({ ok: false });
    failing = false;
    expect(await run(1)).toEqual(ok({ orders: 100, failedFacts: 0, pages: 1, finished: false }));
    expect(await historyRead()).toBe(false);
    expect(await run(1)).toEqual(ok({ orders: 1, failedFacts: 0, pages: 1, finished: true }));
    expect(await historyRead()).toBe(true);
    // Its window ends when it first started, and it does nothing once it is done.
    expect(new Set(windows.map((window) => window.to.toString()))).toEqual(
      new Set([NOW.toString()]),
    );
    expect(await new BackfillDiscountUses(openGate(), deps).execute(system(), {})).toEqual(
      ok({ orders: 0, failedFacts: 0, pages: 0, finished: true }),
    );
  });

  it('sums the cost of a range of days by kind, orders once, with what was given back apart', async () => {
    const [a, b] = [ids.next<'Promotion'>(), ids.next<'Promotion'>()];
    const day = '2033-06-10T03:00:00Z';
    const both = placed(day, [
      { key: a, platform: 600n },
      { key: b, seller: 400n },
      { key: 'free-shipping:metro', kind: 'FREE_SHIPPING', platform: 550n },
    ]);
    const first = placed(day, [{ key: 'first-order', kind: 'FIRST_ORDER', platform: 1_000n }]);
    const unknown = placed(day, [{ key: a, platform: 200n, known: false }], 2);
    const cancelled = placed(day, [{ key: a, platform: 300n }]);
    const outside = placed('2033-06-12T03:00:00Z', [{ key: a, platform: 9_000n }]);
    refund(both.orderId, { sellerShare: 100n, platformShare: 300n });
    cancel(cancelled.orderId);
    changed.orders = [both, first, unknown, cancelled, outside].map((o) => o.orderId);
    expect(await sync()).toEqual(ok({ orders: 5, failedFacts: 0 }));

    const days = range('2033-06-09', '2033-06-11');
    const totals = await reading(() => reader.discountTotals(market, currency, days));
    expect(totals).toEqual({
      kept: { orders: 3, amount: 2_350n, platformShare: 2_050n, sellerShare: 300n },
      byKind: [
        { kind: 'promotion', uses: 3, amount: 800n, platformShare: 500n, sellerShare: 300n },
        { kind: 'first-order', uses: 1, amount: 1_000n, platformShare: 1_000n, sellerShare: 0n },
        { kind: 'free-shipping', uses: 1, amount: 550n, platformShare: 550n, sellerShare: 0n },
      ],
      promotions: expect.arrayContaining([
        { key: a, uses: 2, amount: 500n, platformShare: 500n, sellerShare: 0n },
        { key: b, uses: 1, amount: 300n, platformShare: 0n, sellerShare: 300n },
      ]) as unknown,
      released: { orders: 1, amount: 300n, platformShare: 300n, sellerShare: 0n },
      returned: { orders: 1, amount: 400n },
    });

    const sales = await reading(() => reader.salesByDiscount(market, currency, days));
    const of = (key: string) => sales.find((row) => row.key === key);
    expect(sales).toHaveLength(4);
    // The order of two sellers it is not known for adds no sales, and is told.
    expect(of(a)).toMatchObject({ orders: 2, unknownOrders: 1, sales: 10_000n, cost: 500n });
    // The same seller order counts for each discount on it (C4).
    expect(of(b)).toMatchObject({ orders: 1, unknownOrders: 0, sales: 10_000n, cost: 300n });
    expect(of('free-shipping:metro')).toMatchObject({ kind: 'free-shipping', cost: 550n });

    expect(await reading(() => reader.salesByDiscount(market, 'XXX', days))).toEqual([]);
    // Only the named discount of the named orders, after refunds; a cancelled one is gone.
    const costOf = (named: readonly { orderId: string; key: string }[]) =>
      reading(() => reader.costOfUses(market, currency, days, named));
    expect(
      await costOf([
        { orderId: both.orderId, key: b },
        { orderId: cancelled.orderId, key: a },
        { orderId: outside.orderId, key: a },
      ]),
    ).toEqual({ uses: 1, amount: 300n });
    expect(await costOf([])).toEqual({ uses: 0, amount: 0n });
    const nothing = await reading(() => reader.discountTotals(other, currency, days), other);
    expect(nothing.kept.orders).toBe(0);
  });

  it('counts a new buyer once per checkout, and its seller orders by first or repeat', async () => {
    const order = async (
      paidAt: string,
      buyerFirst: boolean | null,
      orderId = ids.next<'Order'>(),
    ) => {
      const goods = { amount: 1_100n, tax: 100n };
      await db.unitOfWork.run(
        market,
        async () =>
          ok(
            await recorder.recordSellerOrder(
              market,
              {
                sellerOrderId: ids.next<'SellerOrder'>(),
                orderId,
                sellerId: ids.next<'Seller'>(),
                currency,
                goods,
                units: 1,
                shipping: { amount: 0n, tax: 0n },
                paidAt: Temporal.Instant.from(paidAt),
                cancelledAt: null,
                shippedAt: null,
                shippedOnTime: null,
                deliveredAt: null,
                delivery: { method: 'instant', state: null },
                platformTax: { shippingTaxRecorded: true, platformRegistered: null },
                buyerFirst: { order: buyerFirst, withSeller: buyerFirst },
              },
              [{ categoryId: UNKNOWN_CATEGORY, goods, units: 1 }],
              {
                sellerRegistered: null,
                sellerZone: null,
                lines: [{ goods, rateBps: 1000, platformDiscount: 0n }],
              },
            ),
          ),
        { isolation: 'serializable' },
      );
      return orderId;
    };
    const twoSellers = await order('2033-07-10T03:00:00Z', true);
    await order('2033-07-10T03:00:00Z', true, twoSellers);
    await order('2033-07-10T04:00:00Z', true);
    await order('2033-07-10T05:00:00Z', false);
    await order('2033-07-10T06:00:00Z', null);
    await order('2033-07-12T06:00:00Z', true);
    const count = (cur: string) =>
      reading(() => reader.buyerCounts(market, cur, range('2033-07-09', '2033-07-11')));
    expect(await count(currency)).toEqual({
      newBuyers: 2,
      firstOrders: 3,
      repeatOrders: 1,
      unknownOrders: 1,
    });
    expect(await count('XXX')).toMatchObject({ newBuyers: 0, firstOrders: 0 });
  });

  it('belongs to the system actor only', async () => {
    await expectSystemOnly(code, (context) =>
      new SyncDiscountUses(openGate(), deps).execute(context, { span: 'recent', job: 'test' }),
    );
    await expectSystemOnly(code, (context) =>
      new BackfillDiscountUses(openGate(), deps).execute(context, {}),
    );
    expect(windows).toEqual([]);
  });
});
