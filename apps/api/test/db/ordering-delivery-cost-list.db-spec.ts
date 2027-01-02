import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { AdminListDeliveryCosts } from '../../src/modules/ordering/application/use-cases/admin-list-delivery-costs.use-case';
import {
  deliveryCostStage,
  deliveryNet,
  type DeliveryCostExtra,
  type DeliveryCostFilter,
  type DeliveryCostSort,
} from '../../src/modules/ordering/domain/admin-delivery-cost-list';
import type { OrderState } from '../../src/modules/ordering/domain/order';
import { parseOrderReference } from '../../src/modules/ordering/domain/order-reference';
import { PrismaAdminDeliveryCostListReader } from '../../src/modules/ordering/infrastructure/prisma-admin-delivery-cost-list.reader';
import { PrismaOrderRepository } from '../../src/modules/ordering/infrastructure/prisma-order.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { FakeLabels, testReference } from '../support/ordering-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import type {
  DeliveryCostAnswer,
  DeliveryCostReader,
} from '../../src/modules/ordering/application/ports/delivery-cost.reader';

// The admin Delivery costs list on PostgreSQL, as the application role, for both Market fixtures:
// only paid seller orders with a courier quote (never a pickup or an order without a quote), the
// quote's price, margin and the fee the buyer paid, the tabs and their counts, the filters, the
// exact references, the search by customer or store, the sorts with their tie, the paging with its
// total and its keyset cursor, and that another Market's rows never show. Other files write orders
// into the same database at the same time, so every read here is scoped to this file's own
// sellers, and the tab counts are only compared with a lower bound.

const T0 = Temporal.Instant.from('2026-12-04T10:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

const NO_FILTER: DeliveryCostFilter = {
  ids: null,
  tab: 'all',
  reference: null,
  orderReference: null,
  deliveryMethod: null,
  fleet: null,
  sellerId: null,
  paidFrom: null,
  paidTo: null,
  parties: null,
};
const NEWEST: DeliveryCostSort = { key: 'paid', direction: 'desc' };

type Stage = 'to-prepare' | 'ready' | 'shipped' | 'delivered';

const NO_COSTS: DeliveryCostReader = {
  costsOf: (): Promise<DeliveryCostAnswer> =>
    Promise.resolve({ available: true, costs: new Map() }),
};

describe.each(TEST_MARKETS)('admin delivery cost list in market %s (database)', (code) => {
  const market = marketOf(code);
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let db: Persistence;
  let orders: PrismaOrderRepository;
  let reader: PrismaAdminDeliveryCostListReader;
  let admin: CallContext;

  beforeAll(() => {
    db = createPersistence();
    orders = new PrismaOrderRepository(db.service);
    reader = new PrismaAdminDeliveryCostListReader(db.service);
    admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
  });
  afterAll(() => db.close());

  /**
   * One order of one seller, paid at the clock's time unless `paid` is false, moved to `stage`;
   * the clock moves a minute after it.
   */
  const shipment = async (
    sellerId: Id<'Seller'>,
    stage: Stage,
    options: {
      paid?: boolean;
      accountId?: Id<'Account'>;
      method?: 'pickup' | 'instant' | 'same_day';
      fleet?: string;
      /** The fleet's price and the platform's margin frozen on the seller order. */
      quote?: { price: bigint; margin: bigint };
      /** The free delivery the platform gave, off the fee. */
      freeDelivery?: bigint;
      total?: bigint;
      tracking?: string;
      attention?: 'no-carrier' | 'carrier-exception' | 'carrier-cancelled';
      /** Flagged Cost over cap by shipping's event. */
      costOverCap?: boolean;
      /**
       * A delivery fee and its tax; the tax is outside the fee unless `inclusive`. A null tax is a
       * fee placed before its tax was recorded.
       */
      fee?: { amount: bigint; tax: bigint; inclusive: boolean } | { amount: bigint; tax: null };
      /** Keep the clock where it is, to pay several orders at one instant. */
      sameInstant?: boolean;
    } = {},
  ) => {
    const paid = options.paid ?? true;
    const now = clock.now();
    const orderId = ids.next<'Order'>();
    const sellerOrderId = ids.next<'SellerOrder'>();
    const total = options.total ?? 1000n;
    // The goods: the total less the fee and any tax outside it.
    const subtotal =
      total +
      (options.freeDelivery ?? 0n) -
      (options.fee?.amount ?? 0n) -
      (options.fee !== undefined && options.fee.tax !== null && !options.fee.inclusive
        ? options.fee.tax
        : 0n);
    const feeTax = options.fee !== undefined && options.fee.tax !== null ? options.fee : null;
    const order: OrderState = {
      id: orderId,
      reference: testReference(),
      marketId: market.marketId,
      accountId: options.accountId ?? ids.next<'Account'>(),
      status: paid ? 'confirmed' : 'pending-payment',
      cancelReason: null,
      paymentState: paid ? 'captured' : 'none',
      total: money(total, currency),
      reservationId: ids.next<'Reservation'>(),
      stripeIdempotencyKey: `checkout-${orderId}`,
      stripePaymentIntentId: paid ? `pi_${orderId.replaceAll('-', '')}` : null,
      paymentExpiresAt: now.add({ minutes: 30 }),
      createdAt: now,
      confirmedAt: paid ? now : null,
      cancelledAt: null,
      version: 1,
      taxStrategyId: null,
      platformRegistered: null,
      platformRegistrationPeriodId: null,
      shipToSealed: null,
      sellerOrders: [
        {
          id: sellerOrderId,
          sellerId,
          position: 1,
          subtotal,
          shipping: options.fee?.amount ?? 0n,
          discount: 0n,
          shippingDiscount: options.freeDelivery ?? 0n,
          freeDeliveryReason: null,
          shippingTaxRateBps: feeTax === null ? null : 1000,
          shippingTax: feeTax?.tax ?? null,
          shippingTaxInclusive: feeTax?.inclusive ?? null,
          sellerRegistered: null,
          registrationPeriodId: null,
          total,
          fulfilment: 'to-ship',
          carrier: null,
          trackingRef: null,
          shippedAt: null,
          deliveredAt: null,
          inventoryRecordedAt: null,
          cancelledAt: null,
          ledgerState: 'not-applicable',
          deliveryMethod: options.method ?? 'instant',
          deliveryWindow: null,
          readyAt: null,
          readyPrepMinutes: null,
          acceptedAt: paid ? now : null,
          acceptBy: null,
          acceptTargetAt: null,
          readyDeadlineAt: null,
          collectDeadlineAt: null,
          cancelKind: null,
          rejectReason: null,
          deliveryAttention: null,
          buyerFirst: null,
          deliveryQuote:
            options.fleet === undefined
              ? null
              : {
                  quoteId: ids.next<'DeliveryQuote'>(),
                  fleet: options.fleet,
                  quoteAmount: options.quote?.price ?? 0n,
                  marginAmount: options.quote?.margin ?? 0n,
                  parcel: null,
                  quotedAt: now,
                  expiresAt: now.add({ minutes: 10 }),
                },
        },
      ],
      lines: [
        {
          id: ids.next<'OrderLine'>(),
          sellerOrderId,
          offerId: ids.next<'Offer'>(),
          variantId: ids.next<'Variant'>(),
          quantity: 1,
          unitPrice: money(subtotal, currency),
          lineAmount: subtotal,
          discountAmount: 0n,
          discountSellerShare: 0n,
          discountPlatformShare: 0n,
          taxInclusive: true,
          reservationLineId: ids.next<'ReservationLine'>(),
          commissionRateBps: 1500,
          commissionRateReason: 'standard',
          exclusiveSeller: false,
          taxRateBps: null,
          taxAmount: null,
          taxCategoryCode: null,
        },
      ],
    };
    const stored = await db.unitOfWork.run(market, async () => {
      await orders.insert(market, order);
      const tx = db.service.tx(market);
      const at = (minutes: number) => new Date(now.add({ minutes }).epochMilliseconds);
      const shipped = stage === 'shipped' || stage === 'delivered';
      await tx.orderingSellerOrder.updateMany({
        where: { marketId: market.marketId, id: sellerOrderId },
        data: {
          ...(stage === 'to-prepare' ? {} : { readyAt: at(5) }),
          ...(shipped
            ? {
                fulfilment: stage === 'delivered' ? 'delivered' : 'shipped',
                shippedAt: at(10),
                carrier: 'Courier',
                trackingRef: options.tracking ?? null,
              }
            : {}),
          ...(stage === 'delivered' ? { deliveredAt: at(20) } : {}),
          ...(options.attention === undefined ? {} : { deliveryAttention: options.attention }),
          ...(options.costOverCap === true ? { fallbackOverCapAt: at(1) } : {}),
        },
      });
      return ok(undefined);
    });
    if (!stored.ok) throw new Error('could not store the order');
    if (options.sameInstant !== true) clock.advance(Temporal.Duration.from({ minutes: 1 }));
    return { orderId, sellerOrderId };
  };

  /** A courier delivery quoted at 1000 plus a margin of 300, unless `quote` says otherwise. */
  const quoted = (fleet = 'uber_direct', price = 1000n, margin = 300n) => ({
    fleet,
    quote: { price, margin },
    fee: { amount: price + margin, tax: null },
    total: 20000n,
  });

  /** A refund of `shipping` delivery money (tax inside it) and `goods` more, in `state`. */
  const refund = async (
    sellerId: Id<'Seller'>,
    order: { orderId: Id<'Order'>; sellerOrderId: Id<'SellerOrder'> },
    state: 'pending' | 'succeeded' | 'failed',
    amounts: { shipping: bigint; goods?: bigint; total?: bigint },
  ) => {
    const gross = amounts.shipping + (amounts.goods ?? 0n);
    const at = new Date(clock.now().epochMilliseconds);
    const id = ids.next<'Refund'>();
    const stored = await db.unitOfWork.run(market, async () => {
      const tx = db.service.tx(market);
      if (state !== 'failed') {
        await tx.orderingSellerOrder.updateMany({
          where: { marketId: market.marketId, id: order.sellerOrderId },
          data: {
            refundedAmount: { increment: gross },
            ...(gross === amounts.total ? { refundedInFull: true } : {}),
          },
        });
      }
      await tx.orderingRefund.create({
        data: {
          id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          orderId: order.orderId,
          sellerOrderId: order.sellerOrderId,
          sellerId,
          currency,
          grossAmount: gross,
          taxAmount: 0n,
          shippingGrossAmount: amounts.shipping,
          shippingTaxAmount: 0n,
          // The rate is set exactly when delivery money goes back (CHECK).
          shippingTaxRateBps: amounts.shipping === 0n ? null : 0,
          shippingTaxInclusive: amounts.shipping === 0n ? null : true,
          reason: 'other',
          actorPopulation: 'admin',
          actorAccountId: ids.next<'Account'>(),
          state,
          stripeIdempotencyKey: `refund-${id}`,
          stripeRefundId: state === 'succeeded' ? `re_${id.replaceAll('-', '')}` : null,
          requestedAt: at,
          settledAt: state === 'pending' ? null : at,
        },
      });
      return ok(undefined);
    });
    if (!stored.ok) throw new Error('could not store the refund');
  };

  const rowsOf = async (sellerId: Id<'Seller'>) => {
    const rows = await db.unitOfWork.run(
      market,
      async () =>
        ok(
          await reader.page(
            market,
            { ...NO_FILTER, sellerId },
            { key: 'paid', direction: 'asc' },
            0,
            50,
          ),
        ),
      { readOnly: true },
    );
    if (!rows.ok) throw new Error('read failed');
    return rows.value;
  };
  const NO_EXTRA: DeliveryCostExtra = {
    fallbackFleet: null,
    bookedPrice: null,
    absorbed: null,
    capMinor: null,
    overCap: false,
    feesPaid: null,
    chargedPrice: null,
    chargedOther: null,
  };

  const idsOf = async (filter: Partial<DeliveryCostFilter>, sort: DeliveryCostSort = NEWEST) => {
    const rows = await db.unitOfWork.run(
      market,
      async () => ok(await reader.page(market, { ...NO_FILTER, ...filter }, sort, 0, 50)),
      { readOnly: true },
    );
    if (!rows.ok) throw new Error('read failed');
    return rows.value.map((row) => row.sellerOrderId);
  };

  it('lists paid seller orders with a courier quote only, newest payment first', async () => {
    const sellerId = ids.next<'Seller'>();
    const first = await shipment(sellerId, 'to-prepare', quoted());
    const second = await shipment(sellerId, 'shipped', quoted('zoom2u'));
    // Never listed: a pickup (no quote), an order placed before quotes, and an unpaid order.
    await shipment(sellerId, 'ready', { method: 'pickup' });
    await shipment(sellerId, 'ready', {});
    await shipment(sellerId, 'to-prepare', { ...quoted(), paid: false });

    expect(await idsOf({ sellerId })).toEqual([second.sellerOrderId, first.sellerOrderId]);
  });

  it('reads the quote, the margin and what the buyer paid, tax included', async () => {
    const sellerId = ids.next<'Seller'>();
    // The fee excludes its tax, so the buyer paid the fee plus the tax.
    const order = await shipment(sellerId, 'to-prepare', {
      fleet: 'auspost',
      quote: { price: 900n, margin: 100n },
      fee: { amount: 1000n, tax: 100n, inclusive: false },
      total: 5000n,
    });
    const rows = await db.unitOfWork.run(
      market,
      async () => ok(await reader.page(market, { ...NO_FILTER, sellerId }, NEWEST, 0, 10)),
      { readOnly: true },
    );
    if (!rows.ok) throw new Error('read failed');
    const [row] = rows.value;
    expect(row?.sellerOrderId).toBe(order.sellerOrderId);
    expect(row).toMatchObject({
      fleet: 'auspost',
      fleetPrice: { amount: 900n, currency },
      margin: { amount: 100n, currency },
      buyerPaid: { amount: 1100n, currency },
      costOverCap: false,
    });
    expect(deliveryCostStage(row!)).toBe('to-prepare');
  });

  it('takes free delivery, whole or in part, off what the buyer paid', async () => {
    const sellerId = ids.next<'Seller'>();
    await shipment(sellerId, 'delivered', { ...quoted(), freeDelivery: 1300n });
    await shipment(sellerId, 'delivered', { ...quoted(), freeDelivery: 500n });
    await shipment(sellerId, 'delivered', quoted());
    const rows = await rowsOf(sellerId);
    expect(rows.map((row) => row.buyerPaid.amount)).toEqual([0n, 800n, 1300n]);
    // The courier cost 1000 each time.
    expect(rows.map((row) => deliveryNet(row, NO_EXTRA)?.amount?.amount)).toEqual([
      -1000n,
      -200n,
      300n,
    ]);
  });

  it('takes off the delivery money of the refunds that succeeded, and of no other', async () => {
    const sellerId = ids.next<'Seller'>();
    const part = await shipment(sellerId, 'delivered', quoted());
    await refund(sellerId, part, 'succeeded', { shipping: 300n });
    await refund(sellerId, part, 'succeeded', { shipping: 200n, goods: 700n });
    await refund(sellerId, part, 'pending', { shipping: 100n });
    await refund(sellerId, part, 'failed', { shipping: 400n });
    const goodsOnly = await shipment(sellerId, 'delivered', quoted());
    await refund(sellerId, goodsOnly, 'succeeded', { shipping: 0n, goods: 500n });
    // Free delivery in part, then everything the buyer did pay for delivery goes back.
    const whole = await shipment(sellerId, 'delivered', { ...quoted(), freeDelivery: 500n });
    await refund(sellerId, whole, 'succeeded', { shipping: 800n });
    const rows = await rowsOf(sellerId);
    expect(rows.map((row) => row.buyerPaid.amount)).toEqual([800n, 1300n, 0n]);
    expect(rows.map((row) => deliveryNet(row, NO_EXTRA)?.amount?.amount)).toEqual([
      -200n,
      300n,
      -1000n,
    ]);
  });

  it('reads whether a courier was booked, and the delivery flag', async () => {
    const sellerId = ids.next<'Seller'>();
    await shipment(sellerId, 'ready', quoted());
    const booked = await shipment(sellerId, 'ready', {
      ...quoted(),
      attention: 'carrier-cancelled',
    });
    await db.unitOfWork.run(market, async () =>
      ok(await orders.saveCourierBooked(market, booked.sellerOrderId, clock.now())),
    );
    const rows = await rowsOf(sellerId);
    expect(rows.map((row) => [row.courierBooked, row.deliveryAttention])).toEqual([
      [false, null],
      [true, 'carrier-cancelled'],
    ]);
  });

  it('counts a part closed before a courier was booked as no delivery', async () => {
    const sellerId = ids.next<'Seller'>();
    const closed = await shipment(sellerId, 'to-prepare', quoted());
    await refund(sellerId, closed, 'succeeded', { shipping: 1300n, goods: 18700n, total: 20000n });
    const [row] = await rowsOf(sellerId);
    expect(deliveryCostStage(row!)).toBe('refunded');
    expect(deliveryNet(row!, NO_EXTRA)).toEqual({ status: 'not-counted', amount: null });
  });

  it('splits the tabs: over cap, in progress, delivered, cancelled', async () => {
    const sellerId = ids.next<'Seller'>();
    const open = await shipment(sellerId, 'to-prepare', quoted());
    const over = await shipment(sellerId, 'ready', { ...quoted(), costOverCap: true });
    const sent = await shipment(sellerId, 'shipped', quoted());
    const done = await shipment(sellerId, 'delivered', quoted());
    // Delivered or shipped away from an open flag: the flag no longer asks for a look once done.
    const doneOver = await shipment(sellerId, 'delivered', { ...quoted(), costOverCap: true });
    const cancelled = await shipment(sellerId, 'to-prepare', quoted());
    await db.unitOfWork.run(market, async () => {
      await db.service.tx(market).orderingSellerOrder.updateMany({
        where: { marketId: market.marketId, id: cancelled.sellerOrderId },
        data: {
          cancelledAt: new Date(clock.now().epochMilliseconds),
          cancelKind: 'admin',
        },
      });
      return ok(undefined);
    });

    const of = (tab: DeliveryCostFilter['tab']) => idsOf({ sellerId, tab });
    expect((await of('all')).sort()).toEqual(
      [open, over, sent, done, doneOver, cancelled].map((o) => o.sellerOrderId).sort(),
    );
    expect(await of('cost-over-cap')).toEqual([over.sellerOrderId]);
    expect((await of('in-progress')).sort()).toEqual(
      [open, over, sent].map((o) => o.sellerOrderId).sort(),
    );
    expect((await of('delivered')).sort()).toEqual(
      [done, doneOver].map((o) => o.sellerOrderId).sort(),
    );
    expect(await of('cancelled')).toEqual([cancelled.sellerOrderId]);

    const counts = await db.unitOfWork.run(
      market,
      async () => ok(await reader.countByTab(market)),
      {
        readOnly: true,
      },
    );
    if (!counts.ok) throw new Error('read failed');
    expect(counts.value.all).toBeGreaterThanOrEqual(6);
    expect(counts.value.costOverCap).toBeGreaterThanOrEqual(1);
    expect(counts.value.inProgress).toBeGreaterThanOrEqual(3);
    expect(counts.value.delivered).toBeGreaterThanOrEqual(2);
    expect(counts.value.cancelled).toBeGreaterThanOrEqual(1);
    expect(counts.value.all).toBe(
      counts.value.inProgress + counts.value.delivered + counts.value.cancelled,
    );
  });

  it('filters by method, fleet, seller and payment time', async () => {
    const sellerId = ids.next<'Seller'>();
    const a = await shipment(sellerId, 'to-prepare', {
      ...quoted('uber_direct'),
      method: 'instant',
    });
    const b = await shipment(sellerId, 'to-prepare', { ...quoted('zoom2u'), method: 'same_day' });
    const c = await shipment(sellerId, 'to-prepare', { ...quoted('zoom2u'), method: 'instant' });
    expect(await idsOf({ sellerId, fleet: 'zoom2u' })).toEqual([c.sellerOrderId, b.sellerOrderId]);
    expect(await idsOf({ sellerId, deliveryMethod: 'same_day' })).toEqual([b.sellerOrderId]);
    expect(await idsOf({ sellerId, deliveryMethod: 'instant', fleet: 'uber_direct' })).toEqual([
      a.sellerOrderId,
    ]);
    const all = await idsOf({ sellerId });
    expect(all).toHaveLength(3);
    expect(await idsOf({ sellerId: ids.next<'Seller'>() })).toEqual([]);
  });

  it('narrows to the selected seller orders of an export, beside the filter', async () => {
    const sellerId = ids.next<'Seller'>();
    const a = await shipment(sellerId, 'to-prepare', quoted());
    const b = await shipment(sellerId, 'to-prepare', quoted());
    await shipment(sellerId, 'to-prepare', quoted());
    expect(await idsOf({ sellerId, ids: [a.sellerOrderId, b.sellerOrderId] })).toEqual([
      b.sellerOrderId,
      a.sellerOrderId,
    ]);
  });

  it('finds a delivery by seller order id, order id and the order reference people type', async () => {
    const sellerId = ids.next<'Seller'>();
    const a = await shipment(sellerId, 'to-prepare', quoted());
    await shipment(sellerId, 'to-prepare', quoted());
    expect(await idsOf({ sellerId, reference: a.sellerOrderId })).toEqual([a.sellerOrderId]);
    expect(await idsOf({ sellerId, reference: a.orderId })).toEqual([a.sellerOrderId]);
    const rows = await db.unitOfWork.run(
      market,
      async () =>
        ok(await reader.page(market, { ...NO_FILTER, reference: a.sellerOrderId }, NEWEST, 0, 5)),
      { readOnly: true },
    );
    if (!rows.ok) throw new Error('read failed');
    const typed = parseOrderReference(rows.value[0]!.reference);
    expect(typed).not.toBeNull();
    expect(await idsOf({ sellerId, orderReference: typed })).toEqual([a.sellerOrderId]);
  });

  it('matches the search by customer account or by store', async () => {
    const sellerId = ids.next<'Seller'>();
    const accountId = ids.next<'Account'>();
    const mine = await shipment(sellerId, 'to-prepare', { ...quoted(), accountId });
    await shipment(sellerId, 'to-prepare', quoted());
    expect(await idsOf({ parties: { accountIds: [accountId], sellerIds: [] } })).toEqual([
      mine.sellerOrderId,
    ]);
    expect((await idsOf({ parties: { accountIds: [], sellerIds: [sellerId] } })).length).toBe(2);
  });

  it('sorts by payment time, fleet price and margin, ties by id', async () => {
    const sellerId = ids.next<'Seller'>();
    const low = await shipment(sellerId, 'to-prepare', quoted('uber_direct', 500n, 900n));
    const mid = await shipment(sellerId, 'to-prepare', quoted('uber_direct', 800n, 100n));
    const high = await shipment(sellerId, 'to-prepare', quoted('uber_direct', 1500n, 400n));
    const by = (key: DeliveryCostSort['key'], direction: 'asc' | 'desc') =>
      idsOf({ sellerId }, { key, direction });
    expect(await by('fleet-price', 'asc')).toEqual([low, mid, high].map((o) => o.sellerOrderId));
    expect(await by('margin', 'desc')).toEqual([low, high, mid].map((o) => o.sellerOrderId));
    expect(await by('paid', 'asc')).toEqual([low, mid, high].map((o) => o.sellerOrderId));
  });

  it('answers a page with its total and tab counts through the use case', async () => {
    const sellerId = ids.next<'Seller'>();
    for (let n = 0; n < 3; n += 1) await shipment(sellerId, 'to-prepare', quoted());
    const labels = new FakeLabels();
    const list = new AdminListDeliveryCosts(gate, {
      unitOfWork: db.unitOfWork,
      deliveryCosts: reader,
      labels,
      costReader: NO_COSTS,
    });
    const answer = await list.execute(admin, { sellerId, pageSize: 2, page: 2 });
    if (!answer.ok) throw new Error(answer.error.code);
    expect(answer.value.total).toBe(3);
    expect(answer.value.page).toBe(2);
    expect(answer.value.rows).toHaveLength(1);
    expect(answer.value.rows[0]).toMatchObject({ stage: 'to-prepare', actions: ['view-order'] });
    expect(answer.value.counts.all).toBeGreaterThanOrEqual(3);
  });

  it('walks Previous/Next pages newest payment first with a keyset cursor', async () => {
    const sellerId = ids.next<'Seller'>();
    const made = [];
    for (let n = 0; n < 5; n += 1) made.push(await shipment(sellerId, 'to-prepare', quoted()));
    const list = new AdminListDeliveryCosts(gate, {
      unitOfWork: db.unitOfWork,
      deliveryCosts: reader,
      labels: new FakeLabels(),
      costReader: NO_COSTS,
    });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await list.execute(admin, {
        sellerId,
        limit: 2,
        ...(cursor === null ? {} : { cursor }),
      });
      if (!page.ok) throw new Error(page.error.code);
      expect(page.value.total).toBeNull();
      seen.push(...page.value.rows.map((row) => row.sellerOrderId));
      cursor = page.value.nextCursor;
    } while (cursor !== null);
    expect(seen).toEqual(made.map((o) => o.sellerOrderId).reverse());
  });

  it('walks seller orders paid at the same instant by id, skipping and repeating none', async () => {
    const sellerId = ids.next<'Seller'>();
    const made = [];
    for (let n = 0; n < 4; n += 1) {
      made.push(await shipment(sellerId, 'to-prepare', { ...quoted(), sameInstant: true }));
    }
    clock.advance(Temporal.Duration.from({ minutes: 1 }));
    const list = new AdminListDeliveryCosts(gate, {
      unitOfWork: db.unitOfWork,
      deliveryCosts: reader,
      labels: new FakeLabels(),
      costReader: NO_COSTS,
    });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await list.execute(admin, {
        sellerId,
        limit: 3,
        ...(cursor === null ? {} : { cursor }),
      });
      if (!page.ok) throw new Error(page.error.code);
      seen.push(...page.value.rows.map((row) => row.sellerOrderId));
      cursor = page.value.nextCursor;
    } while (cursor !== null);
    expect([...seen].sort()).toEqual(made.map((o) => o.sellerOrderId).sort());
    expect(new Set(seen).size).toBe(4);
  });

  it("never shows another Market's deliveries", async () => {
    const sellerId = ids.next<'Seller'>();
    await shipment(sellerId, 'to-prepare', quoted());
    const otherCode = code === 'AU' ? 'ZZ' : 'AU';
    const other = marketOf(otherCode);
    const rows = await db.unitOfWork.run(
      other,
      async () => ok(await reader.page(other, { ...NO_FILTER, sellerId }, NEWEST, 0, 10)),
      { readOnly: true },
    );
    if (!rows.ok) throw new Error('read failed');
    expect(rows.value).toEqual([]);
  });
});
