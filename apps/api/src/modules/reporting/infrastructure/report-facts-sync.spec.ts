import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { fakeRunOnce } from '../../../../test/support/fake-run-once';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import type { UnitOfWork, UnitOfWorkOptions } from '../../../platform/unit-of-work/unit-of-work';
import type { RefundReportFacts, SellerOrderReportFacts } from '../../ordering';
import { UNKNOWN_CATEGORY, UNKNOWN_DELIVERY } from '../domain/facts';
import type { CatalogFacade } from '../../catalog';
import type { OrderingReportingFacade } from '../../ordering';
import type { SellersFacade } from '../../sellers';
import type { ShippingReportingFacade } from '../../shipping';
import { FacadeReportSources, refundSource, sellerOrderSource } from './facade-report-sources';
import type { FactRecorder } from '../application/fact-recorder';
import type { ReportSources, SellerOrderSource } from '../application/ports/report-sources';
import { TransactionConflictError } from '../../../platform/unit-of-work/errors';
import {
  isFactRefusal,
  recordFromEvent,
  reconcileWindowAt,
  type ReportFactsDependencies,
} from '../application/report-facts-sync';

// The event worker of reporting without a database (dashboards upgrade phase 3, PR 10b): a
// delivery is recorded once in a serializable unit, a never-paid seller order is not recorded,
// a failed owner read writes nothing, the request is bounded, and the facade facts map to goods
// by category that always add up.

const T0 = Temporal.Instant.from('2026-11-20T02:00:00Z');
const id = <T extends string>(n: number) =>
  `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}` as Id<T>;

describe.each(TEST_MARKETS)('reporting event worker in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const context = testCallContext(market, 'system');

  const fact = (n: number, paidAt: Temporal.Instant | null): SellerOrderReportFacts => ({
    orderId: id<'Order'>(n),
    sellerOrderId: id<'SellerOrder'>(n),
    sellerId: id<'Seller'>(1),
    currency,
    lines: [
      {
        offerId: id<'Offer'>(n),
        quantity: 2,
        goods: { amount: 2200n, tax: 200n },
        taxRateBps: 1000,
        platformDiscount: 0n,
      },
    ],
    shipping: { amount: 550n, tax: 50n },
    paidAt,
    cancelledAt: null,
    shippedAt: null,
    shippedOnTime: null,
    deliveredAt: null,
    deliveryMethod: 'instant',
    deliveryQuoteId: null,
    buyerFirstOrder: null,
    buyerFirstWithSeller: null,
    sellerRegistered: true,
    shippingTaxRecorded: true,
    platformRegistered: null,
  });

  const setup = (sources: Partial<ReportSources>) => {
    const batches: { sellerOrders: readonly SellerOrderSource[] }[] = [];
    const options: (UnitOfWorkOptions | undefined)[] = [];
    const runOnce = fakeRunOnce();
    const unitOfWork: UnitOfWork = {
      run: () => Promise.reject(new Error('run is not expected')),
      runOnce: (target, delivery, work, opts) => {
        options.push(opts);
        return runOnce(target, delivery, work);
      },
    };
    const recorder = {
      recordBatch: (_m: unknown, batch: { sellerOrders: readonly SellerOrderSource[] }) => {
        batches.push(batch);
        return Promise.resolve();
      },
    } as unknown as FactRecorder;
    const deps: ReportFactsDependencies = {
      unitOfWork,
      recorder,
      clock: new FixedClock(T0),
      sources: sources as ReportSources,
    };
    return { deps, batches, options };
  };
  const delivery = (n: number): EventDelivery => ({
    eventId: id<'event'>(n),
    subscriber: 'reporting.order-paid',
    attempt: 1,
  });

  it('records a delivery once, in a serializable unit, without a never-paid seller order', async () => {
    const { deps, batches, options } = setup({
      sellerOrders: () =>
        Promise.resolve(
          ok(
            [fact(1, T0), fact(2, null)].map((f) =>
              sellerOrderSource(f, new Map(), UNKNOWN_DELIVERY, null),
            ),
          ),
        ),
    });
    const request = { sellerOrders: [{ orderId: id(1), sellerOrderId: null }], refundIds: [] };
    const first = await recordFromEvent(deps, context, delivery(1), request);
    expect(first).toEqual(ok({ handled: true, sellerOrders: 1, refunds: 0 }));
    const again = await recordFromEvent(deps, context, delivery(1), request);
    expect(again).toEqual(ok({ handled: false, sellerOrders: 0, refunds: 0 }));
    expect(batches).toHaveLength(1);
    expect(batches[0]!.sellerOrders.map((s) => s.order.sellerOrderId)).toEqual([id(1)]);
    expect(options.every((o) => o?.isolation === 'serializable')).toBe(true);
  });

  it('writes nothing when an owner read fails, and refuses an oversized request', async () => {
    const { deps, batches } = setup({
      sellerOrders: () =>
        Promise.resolve(err({ code: 'reporting.source-unavailable', cause: 'ordering' })),
    });
    const failed = await recordFromEvent(deps, context, delivery(2), {
      sellerOrders: [{ orderId: id(1), sellerOrderId: null }],
      refundIds: [],
    });
    expect(!failed.ok && failed.error.code).toBe('reporting.source-unavailable');
    const tooMany = await recordFromEvent(deps, context, delivery(3), {
      sellerOrders: [],
      refundIds: Array.from({ length: 101 }, (_, n) => id(n)),
    });
    expect(!tooMany.ok && tooMany.error.code).toBe('validation.failed');
    expect(batches).toHaveLength(0);
  });

  it('places goods in categories that add up: an unknown Offer and an uncovered refund part', () => {
    const known = id<'Offer'>(7);
    const category = id<'Category'>(9);
    const order: SellerOrderReportFacts = {
      ...fact(3, T0),
      lines: [
        {
          offerId: known,
          quantity: 1,
          goods: { amount: 1100n, tax: 100n },
          taxRateBps: 1000,
          platformDiscount: 0n,
        },
        {
          offerId: id<'Offer'>(8),
          quantity: 3,
          goods: { amount: 3300n, tax: 300n },
          taxRateBps: 1000,
          platformDiscount: 0n,
        },
      ],
    };
    const source = sellerOrderSource(
      order,
      new Map([[known, category]]),
      UNKNOWN_DELIVERY,
      'Pacific/Auckland',
    );
    expect(source.order.goods).toEqual({ amount: 4400n, tax: 400n });
    expect(source.order.units).toBe(4);
    expect(source.goods.map((g) => g.categoryId)).toEqual([category, UNKNOWN_CATEGORY]);

    const refund: RefundReportFacts = {
      refundId: id<'Refund'>(1),
      orderId: order.orderId,
      sellerOrderId: order.sellerOrderId,
      sellerId: order.sellerId,
      currency,
      total: { amount: 2750n, tax: 250n },
      shipping: { amount: 550n, tax: 50n },
      refundedAt: T0,
      lines: [
        {
          offerId: known,
          quantity: 1,
          goods: { amount: 1100n, tax: 100n },
          taxRateBps: 1000,
          platformDiscount: 0n,
        },
      ],
      sellerRegistered: false,
    };
    const refunded = refundSource(refund, new Map([[known, category]]), null);
    expect(refunded.goods).toEqual([
      { categoryId: category, goods: { amount: 1100n, tax: 100n }, units: 1 },
      { categoryId: UNKNOWN_CATEGORY, goods: { amount: 1100n, tax: 100n }, units: 0 },
    ]);

    // The tax of the same lines; what the refund's lines do not cover has no known rate.
    expect(source.tax).toEqual({
      sellerRegistered: true,
      sellerZone: 'Pacific/Auckland',
      lines: [
        { goods: { amount: 1100n, tax: 100n }, rateBps: 1000, platformDiscount: 0n },
        { goods: { amount: 3300n, tax: 300n }, rateBps: 1000, platformDiscount: 0n },
      ],
    });
    expect(refunded.tax).toEqual({
      sellerRegistered: false,
      sellerZone: null,
      lines: [
        { goods: { amount: 1100n, tax: 100n }, rateBps: 1000, platformDiscount: 0n },
        { goods: { amount: 1100n, tax: 100n }, rateBps: null, platformDiscount: 0n },
      ],
    });
  });

  it('asks shipping for the region of each delivery and pickup, in region codes only', async () => {
    const [north, south] = code === 'AU' ? ['QLD', 'VIC'] : ['ZA', 'ZB'];
    const quoted = {
      ...fact(11, T0),
      deliveryMethod: 'same_day' as const,
      deliveryQuoteId: id(70),
    };
    const pickup = { ...fact(12, T0), deliveryMethod: 'pickup' as const };
    const legacy = { ...fact(13, T0), deliveryMethod: 'scheduled' as const };
    const asked: unknown[] = [];
    const shipping: Pick<ShippingReportingFacade, 'deliveryRegions'> = {
      deliveryRegions: (_context, request) => {
        asked.push(request);
        return Promise.resolve(
          ok({ quotes: new Map([[id(70), north]]), pickups: new Map([[id<'Seller'>(1), south]]) }),
        );
      },
    };
    const ordering = {
      sellerOrderReportFacts: () => Promise.resolve(ok([quoted, pickup, legacy])),
    } as unknown as OrderingReportingFacade;
    const catalog = {
      offerPrimaryCategories: () => Promise.resolve(ok(new Map())),
    } as unknown as CatalogFacade;
    const zones: (readonly string[])[] = [];
    const sellers: Pick<SellersFacade, 'operatingZones'> = {
      operatingZones: (_context, sellerIds) => {
        zones.push(sellerIds);
        return Promise.resolve(ok(new Map([[id<'Seller'>(1), 'Australia/Perth']])));
      },
    };
    const sources = new FacadeReportSources(ordering, catalog, shipping, sellers);
    const read = await sources.sellerOrders(context, [{ orderId: id(11), sellerOrderId: null }]);
    expect(read.ok && read.value.map((source) => source.order.delivery)).toEqual([
      { method: 'same_day', state: north },
      { method: 'pickup', state: south },
      // Placed before quotes were kept: the state is unknown.
      { method: 'scheduled', state: null },
    ]);
    // The seller's own zone, asked once for the three seller orders.
    expect(read.ok && read.value.map((source) => source.tax.sellerZone)).toEqual(
      Array.from({ length: 3 }, () => 'Australia/Perth'),
    );
    expect(zones).toEqual([[id(1)]]);
    expect(asked).toEqual([{ quoteIds: [id(70)], pickupSellerIds: [id(1)] }]);

    const shippingDown = new FacadeReportSources(
      ordering,
      catalog,
      { deliveryRegions: () => Promise.resolve(err({ code: 'shipping.unavailable' })) },
      sellers,
    );
    // No zone read is no answer: the day would be counted in another zone for good.
    const sellersDown = new FacadeReportSources(ordering, catalog, shipping, {
      operatingZones: () => Promise.resolve(err({ code: 'sellers.unavailable' })),
    });
    for (const down of [shippingDown, sellersDown]) {
      const failed = await down.sellerOrders(context, [{ orderId: id(11), sellerOrderId: null }]);
      expect(!failed.ok && failed.error.code).toBe('reporting.source-unavailable');
    }
  });

  it('reconciles the last seven days', () => {
    expect(reconcileWindowAt(T0)).toEqual({ from: T0.subtract({ hours: 168 }), to: T0 });
  });
});

describe('reporting write failures', () => {
  const prismaError = (code: string, sqlState?: string) =>
    Object.assign(new Error('masked'), {
      name: 'PrismaClientKnownRequestError',
      code,
      meta:
        sqlState === undefined ? {} : { driverAdapterError: { cause: { originalCode: sqlState } } },
    });

  it('counts a value the database refuses as a refusal, and a passing failure as not', () => {
    expect(isFactRefusal(prismaError('P2010', '23514'))).toBe(true); // a CHECK
    expect(isFactRefusal(prismaError('P2010', '22001'))).toBe(true); // too long
    expect(isFactRefusal(prismaError('P2003'))).toBe(true);
    expect(isFactRefusal(new RangeError('another currency'))).toBe(true);
    expect(isFactRefusal(prismaError('P2010', '57014'))).toBe(false); // statement timeout
    expect(isFactRefusal(prismaError('P1017'))).toBe(false); // connection closed
    expect(isFactRefusal(new TransactionConflictError('40001'))).toBe(false);
    expect(isFactRefusal(new Error('connection lost'))).toBe(false);
  });
});
