import { money, ok, parseTenantId, Temporal } from '@mondapac/shared-kernel';
import { testReference } from '../support/ordering-fakes';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { OrderState } from '../../src/modules/ordering/domain/order';
import { PrismaOrderRepository } from '../../src/modules/ordering/infrastructure/prisma-order.repository';
import { PrismaWorkQueueCountReader } from '../../src/modules/ordering/infrastructure/prisma-work-queue-count.reader';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, type Persistence } from './persistence-support';

// The ordering counts of the dashboard's work queue (dashboards upgrade, phase 1) on PostgreSQL, as
// the application role, for both Market fixtures: seller orders past their promise per delivery
// method (not ready by the ready-by time; scheduled not delivered by the window end), with the
// overdue count and the earliest promise passed; refunds pending. Other files write orders into the
// same database at the same time: this file writes and counts under a tenant of its own (the
// reader filters on it), so its counts are exact; its orders are paid in January 2000 as well.

const T0 = Temporal.Instant.from('2000-01-10T00:00:00Z');
const tenant = parseTenantId('work-queue-counts-spec');
if (!tenant.ok) throw new Error('bad tenant');

describe.each(TEST_MARKETS)('ordering work-queue counts in market %s (database)', (code) => {
  const market = testMarketContext(code, tenant.value);
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence;
  let orders: PrismaOrderRepository;
  let reader: PrismaWorkQueueCountReader;

  beforeAll(() => {
    db = createPersistence();
    orders = new PrismaOrderRepository(db.service);
    reader = new PrismaWorkQueueCountReader(db.service);
  });
  afterAll(() => db.close());

  const live = new AbortController().signal;
  const date = (instant: Temporal.Instant) => new Date(instant.epochMilliseconds);

  /**
   * One seller order paid at `paidAt` (its order confirmed then), placed with the delivery method,
   * window and preparation minutes `data` names; the rest of `data` is written after, as the
   * fulfilment units would. `unpaid`: the order is still waiting for its payment (no `paid_at`).
   */
  const sellerOrder = async (
    paidAt: Temporal.Instant,
    data: Record<string, unknown>,
    refund?: {
      readonly gross: bigint;
      readonly state: 'pending' | 'succeeded';
      readonly requestedAt: Temporal.Instant;
    },
    unpaid = false,
  ) => {
    const {
      deliveryMethod = 'instant',
      deliveryWindowStart = null,
      deliveryWindowEnd = null,
      readyPrepMinutes = null,
      ...later
    } = data as {
      deliveryMethod?: 'instant' | 'same_day' | 'pickup' | 'scheduled';
      deliveryWindowStart?: Date | null;
      deliveryWindowEnd?: Date | null;
      readyPrepMinutes?: number | null;
    } & Record<string, unknown>;
    const at = (d: Date) => Temporal.Instant.fromEpochMilliseconds(d.getTime());
    const orderId = ids.next<'Order'>();
    const sellerOrderId = ids.next<'SellerOrder'>();
    const sellerId = ids.next<'Seller'>();
    const order: OrderState = {
      id: orderId,
      reference: testReference(),
      marketId: market.marketId,
      accountId: ids.next<'Account'>(),
      status: unpaid ? 'pending-payment' : 'confirmed',
      cancelReason: null,
      paymentState: unpaid ? 'none' : 'captured',
      total: money(1000n, currency),
      reservationId: ids.next<'Reservation'>(),
      stripeIdempotencyKey: `checkout-${orderId}`,
      stripePaymentIntentId: `pi_${orderId.replaceAll('-', '')}`,
      paymentExpiresAt: paidAt.add({ minutes: 30 }),
      createdAt: paidAt,
      confirmedAt: unpaid ? null : paidAt,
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
          deliveryMethod,
          deliveryWindow:
            deliveryWindowStart === null || deliveryWindowEnd === null
              ? null
              : { start: at(deliveryWindowStart), end: at(deliveryWindowEnd) },
          readyAt: null,
          readyPrepMinutes,
          acceptedAt: unpaid ? null : paidAt,
          acceptBy: null,
          acceptTargetAt: null,
          readyDeadlineAt: null,
          collectDeadlineAt: null,
          cancelKind: null,
          rejectReason: null,
          deliveryAttention: null,
          buyerFirst: null,
          deliveryQuote: null,
        },
      ],
      lines: [
        {
          id: ids.next<'OrderLine'>(),
          sellerOrderId,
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
        },
      ],
    };
    const stored = await db.unitOfWork.run(market, async () => {
      await orders.insert(market, order);
      const tx = db.service.tx(market);
      if (refund !== undefined) {
        // The refunded gross and its refund in one unit (a deferred check compares them).
        const refundId = ids.next<'Refund'>();
        later.refundedAmount = refund.gross;
        await tx.orderingRefund.create({
          data: {
            id: refundId,
            marketId: market.marketId,
            tenantId: market.tenantId,
            orderId,
            sellerOrderId,
            sellerId,
            currency,
            grossAmount: refund.gross,
            taxAmount: 0n,
            shippingGrossAmount: 0n,
            shippingTaxAmount: 0n,
            reason: 'damaged',
            actorPopulation: 'admin',
            actorAccountId: ids.next<'Account'>(),
            state: refund.state,
            stripeIdempotencyKey: `refund-${refundId}`,
            requestedAt: date(refund.requestedAt),
            ...(refund.state === 'succeeded'
              ? {
                  settledAt: date(refund.requestedAt),
                  stripeRefundId: `re_${refundId.replaceAll('-', '')}`,
                }
              : {}),
          },
        });
      }
      if (Object.keys(later).length > 0) {
        await tx.orderingSellerOrder.updateMany({
          where: { marketId: market.marketId, id: sellerOrderId },
          data: later,
        });
      }
      return ok(undefined);
    });
    if (!stored.ok) throw new Error('could not store the order');
    return { orderId, sellerOrderId, sellerId };
  };

  const read = async <T>(work: () => Promise<T>) => {
    const result = await db.unitOfWork.run(market, async () => ok(await work()), {
      readOnly: true,
    });
    if (!result.ok) throw new Error('read failed');
    return result.value;
  };

  it('counts the orders past their promise per delivery method, with overdue and the oldest', async () => {
    const paid = T0.subtract({ hours: 6 });
    // Ready-by = paid + 30 min (5h30 ago): late, and overdue by more than an hour.
    await sellerOrder(paid, { readyPrepMinutes: 30 });
    // Pickup, ready-by = paid + 5h45 (15 min ago): late, not overdue.
    await sellerOrder(paid, { deliveryMethod: 'pickup', readyPrepMinutes: 345 });
    // Same day, ready-by in 2 hours: not late.
    await sellerOrder(paid, { deliveryMethod: 'same_day', readyPrepMinutes: 480 });
    // Marked ready in time, refunded in full, or placed without a promise: never late.
    await sellerOrder(paid, { readyPrepMinutes: 30, readyAt: date(paid.add({ minutes: 20 })) });
    await sellerOrder(
      paid,
      { readyPrepMinutes: 30, refundedInFull: true },
      { gross: 1000n, state: 'succeeded', requestedAt: paid.add({ minutes: 10 }) },
    );
    await sellerOrder(paid, { readyPrepMinutes: null });
    // Ready-by exactly now: not passed yet.
    await sellerOrder(T0.subtract({ minutes: 30 }), { readyPrepMinutes: 30 });
    // Refunded in part: still late, and overdue.
    await sellerOrder(
      paid,
      { readyPrepMinutes: 30 },
      { gross: 500n, state: 'succeeded', requestedAt: paid.add({ minutes: 10 }) },
    );
    // Not paid yet: no promise runs.
    await sellerOrder(paid, { readyPrepMinutes: 30 }, undefined, true);
    // Shipped instant order, ready in time: no delivery-by promise, never late.
    await sellerOrder(paid, {
      readyPrepMinutes: 30,
      readyAt: date(paid.add({ minutes: 20 })),
      fulfilment: 'shipped',
      shippedAt: date(paid.add({ minutes: 25 })),
      carrier: 'Courier',
    });
    // Scheduled, ready but still to ship, window ended 2 hours ago: late and overdue.
    await sellerOrder(paid, {
      deliveryMethod: 'scheduled',
      readyPrepMinutes: 30,
      deliveryWindowStart: date(T0.subtract({ hours: 3 })),
      deliveryWindowEnd: date(T0.subtract({ hours: 2 })),
      readyAt: date(T0.subtract({ hours: 4 })),
    });
    // Scheduled, shipped, window ended 3 hours ago: late and overdue.
    await sellerOrder(paid, {
      deliveryMethod: 'scheduled',
      readyPrepMinutes: 30,
      deliveryWindowStart: date(T0.subtract({ hours: 5 })),
      deliveryWindowEnd: date(T0.subtract({ hours: 3 })),
      readyAt: date(T0.subtract({ hours: 5 })),
      fulfilment: 'shipped',
      shippedAt: date(T0.subtract({ hours: 4 })),
      carrier: 'Courier',
    });
    // Scheduled, window ends in an hour: not late; delivered after its window: not late either.
    await sellerOrder(paid, {
      deliveryMethod: 'scheduled',
      readyPrepMinutes: 30,
      deliveryWindowStart: date(T0),
      deliveryWindowEnd: date(T0.add({ hours: 1 })),
    });
    await sellerOrder(paid, {
      deliveryMethod: 'scheduled',
      readyPrepMinutes: 30,
      deliveryWindowStart: date(T0.subtract({ hours: 5 })),
      deliveryWindowEnd: date(T0.subtract({ hours: 4 })),
      readyAt: date(T0.subtract({ hours: 5 })),
      fulfilment: 'delivered',
      shippedAt: date(T0.subtract({ hours: 5 })),
      deliveredAt: date(T0.subtract({ hours: 3 })),
      carrier: 'Courier',
    });

    const counted = await read(() =>
      reader.lateDeliveries(market, T0, T0.subtract({ hours: 1 }), live),
    );
    expect(counted).toEqual({ count: 5, overdue: 4, oldestAt: paid.add({ minutes: 30 }) });
  });

  it('counts the ready-by time from the acceptance, and never an order waiting for its seller', async () => {
    const paid = T0.subtract({ hours: 6 });
    const late = async (data: Record<string, unknown>) => {
      const { sellerId } = await sellerOrder(paid, { readyPrepMinutes: 30, ...data });
      return read(() =>
        reader.sellerLateOrders(market, sellerId, T0, T0.subtract({ hours: 1 }), live),
      );
    };
    const today = async (data: Record<string, unknown>) => {
      const { sellerId } = await sellerOrder(paid, { readyPrepMinutes: 30, ...data });
      return read(() =>
        reader.sellerToShipToday(
          market,
          sellerId,
          T0,
          T0.subtract({ hours: 12 }),
          T0.add({ hours: 12 }),
          live,
        ),
      );
    };
    // Paid 6 hours ago, accepted 10 minutes ago: ready by 20 minutes from now, not late (it
    // would be by the payment time), and due today.
    const recent = { acceptedAt: date(T0.subtract({ minutes: 10 })) };
    expect(await late(recent)).toEqual({ count: 0, overdue: 0, oldestAt: null });
    expect(await today(recent)).toEqual({ count: 1, overdue: 0, oldestAt: paid });
    // Accepted 2 hours ago: late since 1h30, overdue, the promise from the acceptance.
    const accepted = T0.subtract({ hours: 2 });
    expect(await late({ acceptedAt: date(accepted) })).toEqual({
      count: 1,
      overdue: 1,
      oldestAt: accepted.add({ minutes: 30 }),
    });
    expect((await today({ acceptedAt: date(accepted) })).count).toBe(0);
    // Paid 6 hours ago and still waiting for its seller: neither late nor due (its acceptance
    // deadline is its task).
    const waiting = { acceptedAt: null, acceptBy: date(T0.add({ minutes: 30 })) };
    expect(await late(waiting)).toEqual({ count: 0, overdue: 0, oldestAt: null });
    expect((await today(waiting)).count).toBe(0);
  });

  it('counts nothing at a moment before any promise passed', async () => {
    const counted = await read(() =>
      reader.lateDeliveries(
        market,
        Temporal.Instant.from('1999-01-01T00:00:00Z'),
        Temporal.Instant.from('1998-12-31T23:00:00Z'),
        live,
      ),
    );
    expect(counted).toEqual({ count: 0, overdue: 0, oldestAt: null });
  });

  it('stops before its second round of reads once the dashboard stopped waiting', async () => {
    const stopped = new AbortController();
    stopped.abort();
    await expect(
      read(() => reader.lateDeliveries(market, T0, T0.subtract({ hours: 1 }), stopped.signal)),
    ).rejects.toThrow();
  });

  // The admin queues of the seller accept flow (phase 5) count every seller's orders, so these
  // tests compare the counts before and after their own rows (other tests of this file add some).
  const delta = (before: { count: number; overdue: number }, after: typeof before) => ({
    count: after.count - before.count,
    overdue: after.overdue - before.overdue,
  });

  it("counts every seller's orders waiting for acceptance, the oldest the nearest deadline", async () => {
    const before = await read(() => reader.awaitingAcceptance(market, T0));
    const paid = T0.subtract({ hours: 30 });
    const nearest = T0.subtract({ hours: 20 });
    await sellerOrder(paid, { acceptedAt: null, acceptBy: date(nearest) }); // overdue
    await sellerOrder(paid, { acceptedAt: null, acceptBy: date(T0) }); // overdue: due now
    await sellerOrder(paid, { acceptedAt: null, acceptBy: date(T0.add({ hours: 1 })) });
    await sellerOrder(paid, {}); // accepted: not counted
    await sellerOrder(paid, {
      acceptedAt: null,
      cancelledAt: date(T0),
      cancelKind: 'expired',
    }); // expired: not counted
    await sellerOrder(paid, { acceptedAt: null }, undefined, true); // not paid: not counted
    const after = await read(() => reader.awaitingAcceptance(market, T0));
    expect(delta(before, after)).toEqual({ count: 3, overdue: 2 });
    expect(after.oldestAt).toEqual(nearest);
  });

  it("counts every seller's ready pickups not collected, overdue by their ready time", async () => {
    const stale = T0.subtract({ hours: 24 });
    const before = await read(() => reader.pickupsUncollected(market, stale));
    const paid = T0.subtract({ hours: 90 });
    const oldest = T0.subtract({ hours: 80 });
    const pickup = (data: Record<string, unknown>) =>
      sellerOrder(paid, { deliveryMethod: 'pickup', readyPrepMinutes: 30, ...data });
    await pickup({ readyAt: date(oldest) }); // overdue, the oldest
    await pickup({ readyAt: date(stale) }); // counted, not overdue
    await pickup({}); // not ready: not counted
    await pickup({
      readyAt: date(oldest),
      cancelledAt: date(T0),
      cancelKind: 'uncollected',
    }); // cancelled by the platform: not counted
    await sellerOrder(paid, { readyPrepMinutes: 30, readyAt: date(oldest) }); // not a pickup
    const after = await read(() => reader.pickupsUncollected(market, stale));
    expect(delta(before, after)).toEqual({ count: 2, overdue: 1 });
    expect(after.oldestAt).toEqual(oldest);
  });

  it('counts the paid seller orders with a delivery problem, each one overdue', async () => {
    const before = await read(() => reader.deliveryProblems(market));
    const paid = T0.subtract({ hours: 3 });
    await sellerOrder(paid, { readyPrepMinutes: 30, deliveryAttention: 'no-carrier' });
    await sellerOrder(paid, {
      readyPrepMinutes: 30,
      fulfilment: 'shipped',
      carrier: 'Swift Couriers',
      shippedAt: date(T0),
      deliveryAttention: 'carrier-unknown',
    });
    await sellerOrder(paid, { readyPrepMinutes: 30 }); // no problem: not counted
    await sellerOrder(paid, { readyPrepMinutes: 30, deliveryAttention: 'carrier-exception' });
    // A carrier problem on a part refunded in full or cancelled is over: not counted. A refund
    // is why a cancel can stay unconfirmed, so that reason still counts.
    await sellerOrder(
      paid,
      { readyPrepMinutes: 30, refundedInFull: true, deliveryAttention: 'carrier-exception' },
      { gross: 1000n, state: 'succeeded', requestedAt: paid.add({ minutes: 10 }) },
    );
    await sellerOrder(paid, {
      readyPrepMinutes: 30,
      cancelledAt: date(T0),
      cancelKind: 'admin',
      deliveryAttention: 'carrier-cancelled',
    });
    await sellerOrder(
      paid,
      { readyPrepMinutes: 30, refundedInFull: true, deliveryAttention: 'cancel-unknown' },
      { gross: 1000n, state: 'succeeded', requestedAt: paid.add({ minutes: 10 }) },
    );
    const after = await read(() => reader.deliveryProblems(market));
    expect(delta(before, after)).toEqual({ count: 4, overdue: 4 });
    expect(after.oldestAt).toBeNull();
  });

  it('counts the open paid seller orders whose replacement courier costs over the cap', async () => {
    const before = await read(() => reader.costOverCap(market));
    const paid = T0.subtract({ hours: 3 });
    const over = { readyPrepMinutes: 30, fallbackOverCapAt: date(T0) };
    await sellerOrder(paid, over);
    await sellerOrder(paid, { readyPrepMinutes: 30 }); // within the cap: not counted
    // Settled ones no longer need a look.
    await sellerOrder(paid, { ...over, cancelledAt: date(T0), cancelKind: 'admin' });
    await sellerOrder(
      paid,
      { ...over, refundedInFull: true },
      { gross: 1000n, state: 'succeeded', requestedAt: paid.add({ minutes: 10 }) },
    );
    const after = await read(() => reader.costOverCap(market));
    expect(delta(before, after)).toEqual({ count: 1, overdue: 0 });
    expect(after.oldestAt).toBeNull();
  });

  it('counts the pending refunds, overdue by their request time', async () => {
    const refund = (requestedAt: Temporal.Instant, state: 'pending' | 'succeeded') =>
      sellerOrder(
        T0.subtract({ hours: 72 }),
        // Marked ready in time, so the late count of this file never sees it.
        { readyPrepMinutes: 30, readyAt: date(T0.subtract({ hours: 71 })) },
        { gross: 100n, state, requestedAt },
      );
    await refund(T0.subtract({ hours: 48 }), 'pending');
    await refund(T0.subtract({ hours: 1 }), 'pending');
    await refund(T0.subtract({ hours: 48 }), 'succeeded');

    // The first test's refunds succeeded, so only these two are pending under this file's tenant.
    const counted = await read(() => reader.pendingRefunds(market, T0.subtract({ hours: 24 })));
    expect(counted).toEqual({ count: 2, overdue: 1, oldestAt: T0.subtract({ hours: 48 }) });
  });

  it('counts the orders whose payment failed within the last 24 hours, overdue after the age limit', async () => {
    const cancelled = async (reason: string, at: Temporal.Instant) => {
      const { orderId } = await sellerOrder(at.subtract({ minutes: 10 }), {}, undefined, true);
      const done = await db.unitOfWork.run(market, async () => {
        await db.service.tx(market).orderingOrder.updateMany({
          where: { marketId: market.marketId, id: orderId },
          data: { status: 'cancelled', cancelReason: reason, cancelledAt: date(at) },
        });
        return ok(undefined);
      });
      if (!done.ok) throw new Error('could not cancel the order');
    };
    await cancelled('payment-failed', T0.subtract({ minutes: 30 }));
    await cancelled('provider-failed', T0.subtract({ hours: 5 }));
    // Before the window, and a cancellation that is not a failed payment.
    await cancelled('payment-failed', T0.subtract({ hours: 25 }));
    await cancelled('expired', T0.subtract({ hours: 2 }));

    const counted = await read(() => reader.failedPayments(market, T0, T0.subtract({ hours: 1 })));
    expect(counted).toEqual({ count: 2, overdue: 1, oldestAt: T0.subtract({ hours: 5 }) });
  });

  it('counts one seller`s paid orders placed in some spans of time (tax section PR 0.5)', async () => {
    const at = Temporal.Instant.from('2000-02-01T00:00:00Z');
    const { sellerId } = await sellerOrder(at, {});
    const unpaid = await sellerOrder(at, {}, undefined, true);
    const count = (seller: typeof sellerId, ...spans: [string, string][]) =>
      db.unitOfWork
        .run(market, async () =>
          ok(
            await orders.countPlacedIn(
              market,
              seller,
              spans.map(([from, to]) => ({
                from: Temporal.Instant.from(from),
                to: Temporal.Instant.from(to),
              })),
            ),
          ),
        )
        .then((result) => (result.ok ? result.value : null));
    expect(await count(sellerId, ['2000-02-01T00:00:00Z', '2000-02-02T00:00:00Z'])).toBe(1);
    // Half-open, and counted once by however many spans.
    expect(await count(sellerId, ['2000-01-01T00:00:00Z', '2000-02-01T00:00:00Z'])).toBe(0);
    expect(
      await count(
        sellerId,
        ['1999-01-01T00:00:00Z', '1999-02-01T00:00:00Z'],
        ['2000-01-31T00:00:00Z', '2000-02-02T00:00:00Z'],
      ),
    ).toBe(1);
    expect(await count(unpaid.sellerId, ['2000-01-01T00:00:00Z', '2001-01-01T00:00:00Z'])).toBe(0);
  });

  it('finds the first paid order that was not cancelled, per seller (lawyer`s answer 8)', async () => {
    const at = Temporal.Instant.from('2002-02-01T00:00:00Z');
    const paid = await sellerOrder(at, {});
    const unpaid = await sellerOrder(at, {}, undefined, true);
    const cancelled = await sellerOrder(at, {
      ...{ cancelledAt: date(at), cancelKind: 'admin' },
    });
    const first = await read(() =>
      orders.firstPaidAt(market, [paid.sellerId, unpaid.sellerId, cancelled.sellerId]),
    );
    expect(first).toEqual(new Map([[paid.sellerId, at]]));
  });

  it('counts the paid orders of the whole Market placed in some spans of time (tax section PR 1.8)', async () => {
    const at = Temporal.Instant.from('2001-02-01T00:00:00Z');
    await sellerOrder(at, {});
    await sellerOrder(at, {});
    await sellerOrder(at, {}, undefined, true);
    const count = (...spans: [string, string][]) =>
      db.unitOfWork
        .run(market, async () =>
          ok(
            await orders.countOrdersPlacedIn(
              market,
              spans.map(([from, to]) => ({
                from: Temporal.Instant.from(from),
                to: Temporal.Instant.from(to),
              })),
            ),
          ),
        )
        .then((result) => (result.ok ? result.value : null));
    expect(await count(['2001-02-01T00:00:00Z', '2001-02-02T00:00:00Z'])).toBe(2);
    expect(await count(['2001-01-01T00:00:00Z', '2001-02-01T00:00:00Z'])).toBe(0);
    expect(
      await count(
        ['2001-01-31T00:00:00Z', '2001-02-02T00:00:00Z'],
        ['2001-02-01T00:00:00Z', '2001-02-03T00:00:00Z'],
      ),
    ).toBe(2);
  });
});
