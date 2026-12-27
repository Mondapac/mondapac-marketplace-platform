import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import {
  IN_PROGRESS_STAGES,
  ORDER_STAGES,
  type OrderStage,
} from '../../src/modules/ordering/domain/fulfilment-stage';
import type {
  OrderFilter,
  OrderSort,
} from '../../src/modules/ordering/application/ports/order.repository';
import type { OrderState } from '../../src/modules/ordering/domain/order';
import { PrismaAdminShipmentListReader } from '../../src/modules/ordering/infrastructure/prisma-admin-shipment-list.reader';
import { PrismaOrderRepository } from '../../src/modules/ordering/infrastructure/prisma-order.repository';
import { PrismaWorkQueueCountReader } from '../../src/modules/ordering/infrastructure/prisma-work-queue-count.reader';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { testReference } from '../support/ordering-fakes';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';

// The admin Orders list with its stage chips on PostgreSQL, as the application role, for both Market
// fixtures: an open chip keeps an order with AT LEAST ONE part in the stage, a closed one only an
// order whose parts are ALL closed and that was paid or cancelled; every part condition (stage,
// method, attention, seller...) is met by ONE part; the queue sorts read the columns that the
// trigger on seller_orders keeps; the counts are orders. Other files write orders into the same
// database, so each test reads only its own customer's orders and the Market-wide counts are only
// compared with a lower bound.

const T0 = Temporal.Instant.from('2026-12-01T10:00:00Z');

type PartState =
  | 'awaiting'
  | 'prepare'
  | 'ready'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'refunded'
  | 'over-cap';

interface PartSpec {
  readonly seller: Id<'Seller'>;
  readonly state: PartState;
  readonly method?: 'pickup' | 'instant';
  readonly attention?: 'carrier-exception' | 'no-carrier';
  /** Who cancelled a cancelled part; the admin when absent. */
  readonly cancelKind?: 'uncollected' | 'customer';
  /** Shipping answered `booked` for it (`courier_booked_at`). */
  readonly booked?: boolean;
  /** Minutes after the clock: the accept deadline of an awaiting part, or the ready mark. */
  readonly minutes?: number;
}

describe.each(TEST_MARKETS)('admin order stages in market %s (database)', (code) => {
  const market = marketOf(code);
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence;
  let orders: PrismaOrderRepository;
  let parts: PrismaAdminShipmentListReader;

  beforeAll(() => {
    db = createPersistence();
    orders = new PrismaOrderRepository(db.service);
    parts = new PrismaAdminShipmentListReader(db.service);
  });
  afterAll(() => db.close());

  const FILTER: OrderFilter = {
    status: null,
    reference: null,
    paymentState: null,
    sellerId: null,
    fulfilment: null,
    stage: null,
    from: null,
    to: null,
    parties: null,
  };
  const NEWEST: OrderSort = { key: 'created', direction: 'desc' };

  /** One order of a customer with the given parts, each moved to its state as the flows leave it. */
  const place = async (
    accountId: Id<'Account'>,
    kind: 'paid' | 'pending' | 'expired',
    parts: readonly PartSpec[],
  ) => {
    const now = clock.now();
    const orderId = ids.next<'Order'>();
    const paid = kind === 'paid';
    const sellerOrders = parts.map((spec, index) => ({
      spec,
      id: ids.next<'SellerOrder'>(),
      position: index + 1,
    }));
    const order: OrderState = {
      id: orderId,
      reference: testReference(),
      marketId: market.marketId,
      accountId,
      status: paid ? 'confirmed' : kind === 'pending' ? 'pending-payment' : 'cancelled',
      cancelReason: kind === 'expired' ? 'expired' : null,
      paymentState: paid ? 'captured' : 'none',
      total: money(1000n * BigInt(parts.length), currency),
      reservationId: ids.next<'Reservation'>(),
      stripeIdempotencyKey: `checkout-${orderId}`,
      stripePaymentIntentId: paid ? `pi_${orderId.replaceAll('-', '')}` : null,
      paymentExpiresAt: now.add({ minutes: 30 }),
      createdAt: now,
      confirmedAt: paid ? now : null,
      cancelledAt: kind === 'expired' ? now.add({ minutes: 31 }) : null,
      version: 1,
      taxStrategyId: null,
      platformRegistered: null,
      platformRegistrationPeriodId: null,
      shipToSealed: null,
      sellerOrders: sellerOrders.map(({ spec, id, position }) => ({
        id,
        sellerId: spec.seller,
        position,
        subtotal: 1000n,
        shipping: 0n,
        discount: 0n,
        shippingDiscount: 0n,
        freeDeliveryReason: null,
        shippingTaxRateBps: null,
        shippingTax: null,
        shippingTaxInclusive: null,
        sellerRegistered: null,
        registrationPeriodId: null,
        total: 1000n,
        fulfilment: 'to-ship',
        carrier: null,
        trackingRef: null,
        shippedAt: null,
        deliveredAt: null,
        inventoryRecordedAt: null,
        cancelledAt: null,
        ledgerState: 'not-applicable',
        deliveryMethod: spec.method ?? 'instant',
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
        deliveryQuote: null,
      })),
      lines: sellerOrders.map(({ id }) => ({
        id: ids.next<'OrderLine'>(),
        sellerOrderId: id,
        offerId: ids.next<'Offer'>(),
        variantId: ids.next<'Variant'>(),
        quantity: 1,
        unitPrice: money(1000n, currency),
        lineAmount: 1000n,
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
      })),
    };
    const at = (minutes: number) => new Date(now.add({ minutes }).epochMilliseconds);
    const stored = await db.unitOfWork.run(market, async () => {
      await orders.insert(market, order);
      for (const { spec, id } of sellerOrders) {
        const data: Record<string, unknown> = {
          ...(spec.attention === undefined ? {} : { deliveryAttention: spec.attention }),
          ...(spec.booked === true ? { courierBookedAt: at(1) } : {}),
        };
        switch (spec.state) {
          case 'awaiting':
            Object.assign(data, { acceptedAt: null, acceptBy: at(spec.minutes ?? 30) });
            break;
          case 'ready':
            Object.assign(data, { readyAt: at(spec.minutes ?? 5) });
            break;
          case 'shipped':
            Object.assign(data, { fulfilment: 'shipped', shippedAt: at(10), carrier: 'Courier' });
            break;
          case 'delivered':
            Object.assign(data, {
              fulfilment: 'delivered',
              shippedAt: at(10),
              deliveredAt: at(20),
              carrier: 'Courier',
            });
            break;
          case 'cancelled':
            // An uncollected pickup was ready (the CHECK keeps the ready mark on it).
            Object.assign(data, {
              cancelledAt: at(2),
              cancelKind: spec.cancelKind ?? 'admin',
              ...(spec.cancelKind === 'uncollected' ? { readyAt: at(1) } : {}),
            });
            break;
          case 'refunded': {
            // The refunded gross and its refund in one unit (a deferred check compares them).
            const refundId = ids.next<'Refund'>();
            await db.service.tx(market).orderingRefund.create({
              data: {
                id: refundId,
                marketId: market.marketId,
                tenantId: market.tenantId,
                orderId,
                sellerOrderId: id,
                sellerId: spec.seller,
                currency,
                grossAmount: 1000n,
                taxAmount: 0n,
                shippingGrossAmount: 0n,
                shippingTaxAmount: 0n,
                reason: 'damaged',
                actorPopulation: 'admin',
                actorAccountId: ids.next<'Account'>(),
                state: 'succeeded',
                stripeIdempotencyKey: `refund-${refundId}`,
                requestedAt: at(3),
                settledAt: at(3),
                stripeRefundId: `re_${refundId.replaceAll('-', '')}`,
              },
            });
            Object.assign(data, { refundedInFull: true, refundedAmount: 1000n });
            break;
          }
          case 'over-cap':
            // Accepted, being prepared, and shipping booked a fleet over the Market's cap.
            Object.assign(data, { fallbackOverCapAt: at(4) });
            break;
          default:
            break;
        }
        if (Object.keys(data).length > 0) {
          await db.service.tx(market).orderingSellerOrder.updateMany({
            where: { marketId: market.marketId, id },
            data,
          });
        }
      }
      return ok(undefined);
    });
    if (!stored.ok) throw new Error('could not store the order');
    clock.advance(Temporal.Duration.from({ minutes: 1 }));
    return orderId;
  };

  const read = async (filter: Partial<OrderFilter>, sort: OrderSort = NEWEST) => {
    const rows = await db.unitOfWork.run(
      market,
      async () => ok(await orders.pageAll(market, { ...FILTER, ...filter }, sort, 0, 100)),
      { readOnly: true },
    );
    if (!rows.ok) throw new Error('read failed');
    return rows.value.map((row) => row.id);
  };

  const stagesOf = async (account: Id<'Account'>, order: Id<'Order'>) => {
    const out: OrderStage[] = [];
    for (const stage of ORDER_STAGES) {
      if ((await read({ accountId: account, stage })).includes(order)) out.push(stage);
    }
    return out;
  };

  it('puts every order in the chips and groups its parts earn, and all the rest nowhere', async () => {
    const account = ids.next<'Account'>();
    const s1 = ids.next<'Seller'>();
    const s2 = ids.next<'Seller'>();
    const unpaid = await place(account, 'pending', [{ seller: s1, state: 'prepare' }]);
    const expired = await place(account, 'expired', [{ seller: s1, state: 'prepare' }]);
    const awaiting = await place(account, 'paid', [{ seller: s1, state: 'awaiting' }]);
    const mixed = await place(account, 'paid', [
      { seller: s1, state: 'ready' },
      { seller: s2, state: 'awaiting' },
    ]);
    const done = await place(account, 'paid', [
      { seller: s1, state: 'delivered' },
      { seller: s2, state: 'delivered' },
    ]);
    const half = await place(account, 'paid', [
      { seller: s1, state: 'delivered' },
      { seller: s2, state: 'shipped' },
    ]);
    const deliveredAndCancelled = await place(account, 'paid', [
      { seller: s1, state: 'delivered' },
      { seller: s2, state: 'cancelled' },
    ]);
    const allCancelled = await place(account, 'paid', [
      { seller: s1, state: 'cancelled' },
      { seller: s2, state: 'cancelled' },
    ]);
    const refundedAndDelivered = await place(account, 'paid', [
      { seller: s1, state: 'delivered' },
      { seller: s2, state: 'refunded' },
    ]);

    // Never paid: only Awaiting payment (in progress), or Cancelled (closed); never a part's chip.
    expect(await stagesOf(account, unpaid)).toEqual(['in-progress', 'awaiting-payment']);
    expect(await stagesOf(account, expired)).toEqual(['closed', 'cancelled']);
    expect(await stagesOf(account, awaiting)).toEqual(['needs-action', 'awaiting-acceptance']);
    // At least one part: the order sits in two chips and in both open groups.
    expect(await stagesOf(account, mixed)).toEqual([
      'needs-action',
      'in-progress',
      'awaiting-acceptance',
      'ready',
    ]);
    expect(await stagesOf(account, done)).toEqual(['closed', 'delivered']);
    // A half-finished order is not closed: its shipped part keeps it in progress.
    expect(await stagesOf(account, half)).toEqual(['in-progress', 'shipped']);
    expect(await stagesOf(account, deliveredAndCancelled)).toEqual(['closed', 'delivered']);
    expect(await stagesOf(account, allCancelled)).toEqual(['closed', 'cancelled']);
    expect(await stagesOf(account, refundedAndDelivered)).toEqual(['closed', 'refunded']);
    // All is every order of the customer, paid or not.
    expect((await read({ accountId: account })).length).toBe(9);
  });

  it('meets every part condition with ONE part, never two different ones', async () => {
    const account = ids.next<'Account'>();
    const s1 = ids.next<'Seller'>();
    const s2 = ids.next<'Seller'>();
    // s1 delivered, s2 awaiting acceptance; and a pickup ready beside an instant part awaiting.
    const order = await place(account, 'paid', [
      { seller: s1, state: 'delivered' },
      { seller: s2, state: 'awaiting' },
    ]);
    const pickup = await place(account, 'paid', [
      { seller: s1, state: 'ready', method: 'pickup' },
      { seller: s2, state: 'awaiting', method: 'instant' },
    ]);
    const problem = await place(account, 'paid', [
      { seller: s1, state: 'shipped', attention: 'carrier-exception' },
      { seller: s2, state: 'awaiting' },
    ]);

    const of = (filter: Partial<OrderFilter>) => read({ accountId: account, ...filter });
    expect(await of({ stage: 'awaiting-acceptance', sellerId: s2 })).toEqual([
      problem,
      pickup,
      order,
    ]);
    // s1's part is delivered, not awaiting: the awaiting part of s2 does not count for s1.
    expect(await of({ stage: 'awaiting-acceptance', sellerId: s1 })).toEqual([]);
    expect(await of({ stage: 'pickup-waiting' })).toEqual([pickup]);
    expect(await of({ stage: 'pickup-waiting', deliveryMethod: 'instant' })).toEqual([]);
    expect(await of({ stage: 'pickup-waiting', sellerId: s1, deliveryMethod: 'pickup' })).toEqual([
      pickup,
    ]);
    expect(await of({ stage: 'pickup-waiting', sellerId: s2 })).toEqual([]);
    // The courier problem sits on the shipped part, so a seller filter for the other part drops it.
    expect(await of({ stage: 'courier-problems' })).toEqual([problem]);
    expect(await of({ stage: 'courier-problems', sellerId: s2 })).toEqual([]);
    expect(await of({ attention: 'carrier-exception', sellerId: s1 })).toEqual([problem]);
    expect(await of({ attention: 'carrier-exception', sellerId: s2 })).toEqual([]);
    // Needs action holds all three, once each.
    expect(await of({ stage: 'needs-action' })).toEqual([problem, pickup, order]);
  });

  it('drops a courier problem once its part is cancelled, and keeps the old status filter working', async () => {
    const account = ids.next<'Account'>();
    const s1 = ids.next<'Seller'>();
    const over = await place(account, 'paid', [
      { seller: s1, state: 'cancelled', attention: 'carrier-exception' },
    ]);
    const unpaid = await place(account, 'pending', [{ seller: s1, state: 'prepare' }]);
    expect(await read({ accountId: account, stage: 'courier-problems' })).toEqual([]);
    expect(await read({ accountId: account, attention: 'any' })).toEqual([]);
    expect(await read({ accountId: account, status: 'pending-payment' })).toEqual([unpaid]);
    expect(await read({ accountId: account, status: 'confirmed' })).toEqual([over]);
  });

  it('sorts the queues on the columns the trigger keeps, and keeps them current', async () => {
    const account = ids.next<'Account'>();
    const s1 = ids.next<'Seller'>();
    const late = await place(account, 'paid', [{ seller: s1, state: 'awaiting', minutes: 90 }]);
    const soon = await place(account, 'paid', [
      { seller: s1, state: 'awaiting', minutes: 20 },
      { seller: ids.next<'Seller'>(), state: 'awaiting', minutes: 45 },
    ]);
    const none = await place(account, 'paid', [{ seller: s1, state: 'prepare' }]);
    const queue = (stage: OrderStage, key: OrderSort['key']) =>
      read({ accountId: account, stage }, { key, direction: 'asc' });

    expect(await queue('awaiting-acceptance', 'accept-by')).toEqual([soon, late]);
    expect(await read({ accountId: account }, { key: 'accept-by', direction: 'asc' })).toEqual([
      soon,
      late,
      none,
    ]);

    const column = async (orderId: Id<'Order'>) => {
      const row = await db.unitOfWork.run(market, async () =>
        ok(
          await db.service.tx(market).orderingOrder.findFirstOrThrow({
            where: { marketId: market.marketId, id: orderId },
            select: { nextAcceptBy: true, oldestPickupReadyAt: true },
          }),
        ),
      );
      if (!row.ok) throw new Error('read failed');
      return row.value;
    };
    // The seller accepts one part: the order's deadline moves to the other part's.
    const parts = await db.unitOfWork.run(market, async () =>
      ok(
        await db.service.tx(market).orderingSellerOrder.findMany({
          where: { marketId: market.marketId, orderId: soon },
          orderBy: { acceptBy: 'asc' },
          select: { id: true, acceptBy: true },
        }),
      ),
    );
    if (!parts.ok) throw new Error('read failed');
    const [first, second] = parts.value;
    const before = await column(soon);
    expect(before.nextAcceptBy?.getTime()).toBe(first!.acceptBy!.getTime());
    await db.unitOfWork.run(market, async () => {
      await db.service.tx(market).orderingSellerOrder.updateMany({
        where: { marketId: market.marketId, id: first!.id },
        data: { acceptedAt: new Date(T0.epochMilliseconds) },
      });
      return ok(undefined);
    });
    expect((await column(soon)).nextAcceptBy?.getTime()).toBe(second!.acceptBy!.getTime());
    // Both answered: no open deadline, so the order sorts last and leaves the queue.
    await db.unitOfWork.run(market, async () => {
      await db.service.tx(market).orderingSellerOrder.updateMany({
        where: { marketId: market.marketId, id: second!.id },
        data: {
          cancelledAt: new Date(T0.epochMilliseconds),
          cancelKind: 'seller-rejected',
          rejectReason: 'closed',
        },
      });
      return ok(undefined);
    });
    expect((await column(soon)).nextAcceptBy).toBeNull();
    expect(await queue('awaiting-acceptance', 'accept-by')).toEqual([late]);

    // The oldest ready pickup first.
    const newer = await place(account, 'paid', [
      { seller: s1, state: 'ready', method: 'pickup', minutes: 50 },
    ]);
    const older = await place(account, 'paid', [
      { seller: s1, state: 'ready', method: 'pickup', minutes: 10 },
    ]);
    const instantReady = await place(account, 'paid', [{ seller: s1, state: 'ready' }]);
    expect(await queue('pickup-waiting', 'ready')).toEqual([older, newer]);
    expect((await column(instantReady)).oldestPickupReadyAt).toBeNull();
  });

  it('counts orders per stage, over every order, an order once in each stage it matches', async () => {
    const account = ids.next<'Account'>();
    const s1 = ids.next<'Seller'>();
    const s2 = ids.next<'Seller'>();
    await place(account, 'paid', [
      { seller: s1, state: 'ready' },
      { seller: s2, state: 'awaiting' },
    ]);
    await place(account, 'pending', [{ seller: s1, state: 'prepare' }]);
    const counts = await db.unitOfWork.run(
      market,
      async () => ok(await orders.countStages(market)),
      {
        readOnly: true,
      },
    );
    if (!counts.ok) throw new Error('count failed');
    const stages = counts.value;
    expect(Object.keys(stages).sort()).toEqual([...ORDER_STAGES, 'all'].sort());
    expect(stages['awaiting-acceptance']).toBeGreaterThanOrEqual(1);
    expect(stages.ready).toBeGreaterThanOrEqual(1);
    expect(stages['awaiting-payment']).toBeGreaterThanOrEqual(1);
    expect(stages['needs-action']).toBeGreaterThanOrEqual(1);
    expect(stages['in-progress']).toBeGreaterThanOrEqual(2);
    expect(stages.all).toBeGreaterThanOrEqual(2);
    // A group is the union of its chips, so no chip is larger than its group.
    expect(stages['needs-action']).toBeGreaterThanOrEqual(stages['awaiting-acceptance']);
    expect(stages['closed']).toBeGreaterThanOrEqual(stages.delivered);
    expect(stages.all).toBeGreaterThanOrEqual(stages['in-progress'] + stages.closed - stages.all);
  });

  it('gives the dashboard, per open stage, the very number on that chip', async () => {
    const account = ids.next<'Account'>();
    const s1 = ids.next<'Seller'>();
    const s2 = ids.next<'Seller'>();
    // Two parts at one stage are one order, two stages count the order at each, a ready pickup is at
    // two chips; a cancelled, refunded, delivered or unpaid part is at none.
    for (const parts of [
      [{ seller: s1, state: 'awaiting' }],
      [
        { seller: s1, state: 'prepare' },
        { seller: s2, state: 'prepare' },
      ],
      [
        { seller: s1, state: 'ready', method: 'pickup' },
        { seller: s2, state: 'shipped' },
      ],
      [{ seller: s1, state: 'ready' }],
      [
        { seller: s1, state: 'shipped' },
        { seller: s2, state: 'shipped' },
      ],
      [
        { seller: s1, state: 'cancelled' },
        { seller: s2, state: 'refunded' },
      ],
      [{ seller: s1, state: 'delivered' }],
    ] as const satisfies readonly (readonly PartSpec[])[]) {
      await place(account, 'paid', parts);
    }
    await place(account, 'pending', [{ seller: s1, state: 'prepare' }]);
    // One snapshot for both reads: other files write orders meanwhile.
    const both = await db.unitOfWork.run(
      market,
      async () =>
        ok({
          chips: await orders.countStages(market),
          card: await new PrismaWorkQueueCountReader(db.service).ordersInProgress(
            market,
            new AbortController().signal,
          ),
        }),
      { isolation: 'serializable' },
    );
    if (!both.ok) throw new Error('count failed');
    const { chips, card } = both.value;
    expect(card).toEqual(
      Object.fromEntries(IN_PROGRESS_STAGES.map((stage) => [stage, chips[stage]])),
    );
    for (const stage of IN_PROGRESS_STAGES) expect(card[stage]).toBeGreaterThanOrEqual(1);
    expect(card.ready).toBeGreaterThan(card['pickup-waiting']);
  });

  it('lists the paid parts of the orders a filter keeps (the parts export), and counts them', async () => {
    const account = ids.next<'Account'>();
    const s1 = ids.next<'Seller'>();
    const s2 = ids.next<'Seller'>();
    const s3 = ids.next<'Seller'>();
    const open = await place(account, 'paid', [
      { seller: s1, state: 'delivered' },
      { seller: s2, state: 'awaiting' },
    ]);
    const closed = await place(account, 'paid', [
      { seller: s1, state: 'delivered' },
      { seller: s3, state: 'delivered' },
    ]);
    await place(account, 'pending', [{ seller: s1, state: 'prepare' }]);
    const none = {
      ids: null,
      stage: null,
      reference: null,
      trackingRef: null,
      deliveryMethod: null,
      attention: null,
      cancelKind: null,
      fleet: null,
      sellerId: null,
      paidFrom: null,
      paidTo: null,
      shippedFrom: null,
      shippedTo: null,
      parties: null,
    } as const;
    const partsOf = async (order: Partial<OrderFilter>) => {
      const filter: OrderFilter = { ...FILTER, accountId: account, ...order };
      const result = await db.unitOfWork.run(
        market,
        async () =>
          ok({
            rows: await parts.page(
              market,
              none,
              { key: 'paid', direction: 'desc' },
              0,
              50,
              null,
              filter,
            ),
            total: await parts.count(market, none, filter),
          }),
        { readOnly: true },
      );
      if (!result.ok) throw new Error('read failed');
      return {
        orders: new Set(result.value.rows.map((row) => row.orderId)),
        rows: result.value.rows.length,
        total: result.value.total,
      };
    };

    // The whole order leaves, whatever part put it in the chip: the delivered part of s1 too.
    expect(await partsOf({ stage: 'awaiting-acceptance' })).toEqual({
      orders: new Set([open]),
      rows: 2,
      total: 2,
    });
    expect(await partsOf({ stage: 'closed' })).toEqual({
      orders: new Set([closed]),
      rows: 2,
      total: 2,
    });
    // Unpaid orders have no paid part to list; All keeps the paid parts of every paid order.
    expect(await partsOf({})).toEqual({ orders: new Set([open, closed]), rows: 4, total: 4 });
    // The part filters of the Orders list apply to the order (one part meets them all) ...
    expect(await partsOf({ stage: 'awaiting-acceptance', sellerId: s1 })).toEqual({
      orders: new Set(),
      rows: 0,
      total: 0,
    });
  });

  it('puts an order with an open Cost over cap part in Needs action, and takes it out once the part is done', async () => {
    const account = ids.next<'Account'>();
    const s1 = ids.next<'Seller'>();
    const s2 = ids.next<'Seller'>();
    const flagged = await place(account, 'paid', [
      { seller: s1, state: 'over-cap' },
      { seller: s2, state: 'delivered' },
    ]);
    const done = await place(account, 'paid', [{ seller: s1, state: 'delivered' }]);
    await db.unitOfWork.run(market, async () => {
      // The flag stays on a delivered part, but the chip asks for a look only while it is open.
      await db.service.tx(market).orderingSellerOrder.updateMany({
        where: { marketId: market.marketId, orderId: done },
        data: { fallbackOverCapAt: new Date(T0.epochMilliseconds) },
      });
      return ok(undefined);
    });
    const of = (filter: Partial<OrderFilter>) => read({ accountId: account, ...filter });
    expect(await of({ stage: 'cost-over-cap' })).toEqual([flagged]);
    expect(await of({ stage: 'needs-action' })).toEqual([flagged]);
    expect(await of({ stage: 'cost-over-cap', sellerId: s2 })).toEqual([]);
    expect(await of({ stage: 'cost-over-cap', sellerId: s1 })).toEqual([flagged]);
    const facts = await db.unitOfWork.run(
      market,
      async () => ok(await orders.partFactsOf(market, [flagged, done])),
      { readOnly: true },
    );
    if (!facts.ok) throw new Error('read failed');
    expect([...facts.value.values()].map((fact) => fact.costOverCap).sort()).toEqual([
      false,
      false,
      true,
    ]);
  });

  it('splits the courier parts into the Shipments courier tabs, a pickup into none, and counts each once', async () => {
    const account = ids.next<'Account'>();
    // One part per seller: an order has one seller order for each seller.
    const sellerOf = () => ({ seller: ids.next<'Seller'>() });
    const mine = { accountIds: [account], sellerIds: [] };
    await place(account, 'paid', [
      // Waiting for courier: ready, none booked, no problem.
      { ...sellerOf(), state: 'ready' },
      // Courier booked: a booking, not picked up (ready or still being prepared).
      { ...sellerOf(), state: 'ready', booked: true },
      { ...sellerOf(), state: 'prepare', booked: true },
      // Not ready, no booking: only in All.
      { ...sellerOf(), state: 'prepare' },
      // Problems win over every other tab: a failed delivery after the pickup, no courier found.
      { ...sellerOf(), state: 'shipped', attention: 'carrier-exception', booked: true },
      { ...sellerOf(), state: 'ready', attention: 'no-carrier' },
      // On the way and Delivered.
      { ...sellerOf(), state: 'shipped', booked: true },
      { ...sellerOf(), state: 'delivered', booked: true },
      // Pickups and cancelled parts never wait for or hold a courier.
      { ...sellerOf(), state: 'ready', method: 'pickup' },
      { ...sellerOf(), state: 'cancelled', booked: true },
    ]);
    const base = {
      ids: null,
      stage: null,
      reference: null,
      trackingRef: null,
      deliveryMethod: null,
      attention: null,
      cancelKind: null,
      fleet: null,
      sellerId: null,
      paidFrom: null,
      paidTo: null,
      shippedFrom: null,
      shippedTo: null,
      parties: mine,
    } as const;
    const tab = async (
      courier: 'waiting' | 'problems' | 'booked' | 'on-the-way' | 'delivered' | 'all',
    ) => {
      const result = await db.unitOfWork.run(
        market,
        async () => ok(await parts.count(market, { ...base, courier })),
        { readOnly: true },
      );
      if (!result.ok) throw new Error('read failed');
      return result.value;
    };
    expect({
      waiting: await tab('waiting'),
      problems: await tab('problems'),
      booked: await tab('booked'),
      onTheWay: await tab('on-the-way'),
      delivered: await tab('delivered'),
      all: await tab('all'),
    }).toEqual({ waiting: 1, problems: 2, booked: 2, onTheWay: 1, delivered: 1, all: 9 });
    // The Market-wide counts hold at least this order's parts (other files write orders too).
    const counts = await db.unitOfWork.run(
      market,
      async () => ok(await parts.countByStage(market)),
      {
        readOnly: true,
      },
    );
    if (!counts.ok) throw new Error('read failed');
    expect(counts.value.courier.waiting).toBeGreaterThanOrEqual(1);
    expect(counts.value.courier.all).toBeGreaterThanOrEqual(9);
    expect(counts.value.courier.all).toBeGreaterThanOrEqual(
      counts.value.courier.waiting +
        counts.value.courier.problems +
        counts.value.courier.booked +
        counts.value.courier['on-the-way'] +
        counts.value.courier.delivered,
    );
  });

  it('splits the pickup parts into the Pickups tabs, a courier part into none, and counts each once', async () => {
    const account = ids.next<'Account'>();
    const sellerOf = () => ({ seller: ids.next<'Seller'>() });
    const mine = { accountIds: [account], sellerIds: [] };
    await place(account, 'paid', [
      // Waiting for collection: a ready pickup nobody collected.
      { ...sellerOf(), state: 'ready', method: 'pickup' },
      { ...sellerOf(), state: 'ready', method: 'pickup' },
      // Not ready yet: only in All.
      { ...sellerOf(), state: 'prepare', method: 'pickup' },
      // Collected (a pickup is handed over as `delivered`).
      { ...sellerOf(), state: 'delivered', method: 'pickup' },
      // Not collected: cancelled by the platform for want of collection; another cancel is only in All.
      { ...sellerOf(), state: 'cancelled', method: 'pickup', cancelKind: 'uncollected' },
      { ...sellerOf(), state: 'cancelled', method: 'pickup', cancelKind: 'customer' },
      // Courier parts are never in a pickup tab.
      { ...sellerOf(), state: 'ready' },
      { ...sellerOf(), state: 'delivered', booked: true },
    ]);
    const base = {
      ids: null,
      stage: null,
      reference: null,
      trackingRef: null,
      deliveryMethod: null,
      attention: null,
      cancelKind: null,
      fleet: null,
      sellerId: null,
      paidFrom: null,
      paidTo: null,
      shippedFrom: null,
      shippedTo: null,
      parties: mine,
    } as const;
    const tab = async (pickup: 'waiting' | 'collected' | 'uncollected' | 'all') => {
      const result = await db.unitOfWork.run(
        market,
        async () => ok(await parts.count(market, { ...base, pickup })),
        { readOnly: true },
      );
      if (!result.ok) throw new Error('read failed');
      return result.value;
    };
    expect({
      waiting: await tab('waiting'),
      collected: await tab('collected'),
      uncollected: await tab('uncollected'),
      all: await tab('all'),
    }).toEqual({ waiting: 2, collected: 1, uncollected: 1, all: 6 });
    const counts = await db.unitOfWork.run(
      market,
      async () => ok(await parts.countByStage(market)),
      { readOnly: true },
    );
    if (!counts.ok) throw new Error('read failed');
    // The Market-wide counts hold at least this order's parts (other files write orders too).
    expect(counts.value.pickup.waiting).toBeGreaterThanOrEqual(2);
    expect(counts.value.pickup.collected).toBeGreaterThanOrEqual(1);
    expect(counts.value.pickup.uncollected).toBeGreaterThanOrEqual(1);
    expect(counts.value.pickup.all).toBeGreaterThanOrEqual(6);
    expect(counts.value.pickup.all).toBeGreaterThanOrEqual(
      counts.value.pickup.waiting + counts.value.pickup.collected + counts.value.pickup.uncollected,
    );
  });
});
