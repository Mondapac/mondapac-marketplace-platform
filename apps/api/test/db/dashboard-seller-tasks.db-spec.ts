import { money, ok, Temporal } from '@mondapac/shared-kernel';
import { testReference } from '../support/ordering-fakes';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import type { DisputeCase } from '../../src/modules/commission-payouts/domain/dispute';
import { PrismaDisputeRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-dispute.repository';
import { PrismaPayoutHoldRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-hold.repository';
import { PrismaCommissionPayoutsWorkQueueCountReader } from '../../src/modules/commission-payouts/infrastructure/prisma-work-queue-count.reader';
import type { OrderState } from '../../src/modules/ordering/domain/order';
import { PrismaOrderRepository } from '../../src/modules/ordering/infrastructure/prisma-order.repository';
import { PrismaWaitingOrdersReader } from '../../src/modules/ordering/infrastructure/prisma-waiting-orders.reader';
import { PrismaWorkQueueCountReader } from '../../src/modules/ordering/infrastructure/prisma-work-queue-count.reader';
import type {
  AccountSnapshot,
  AccountStatus,
} from '../../src/modules/payments/domain/connected-account';
import { PrismaConnectedAccountStore } from '../../src/modules/payments/infrastructure/prisma-connected-account-store';
import { PrismaPaymentsWorkQueueCountReader } from '../../src/modules/payments/infrastructure/prisma-work-queue-count.reader';
import { PrismaReviewsWorkQueueCountReader } from '../../src/modules/reviews/infrastructure/prisma-work-queue-count.reader';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import type { WorkQueueCount } from '../../src/platform/work-queue/work-queue-count';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, randomUUID, type Persistence } from './persistence-support';
import { dashboardSellerTasksTestDatabaseUrl } from './test-database';

// The seller tasks of the dashboard (dashboards upgrade, phase 1, PR 6) on PostgreSQL, as the
// application role, for both Market fixtures, seeded through each module's own stores (reviews
// directly): late orders, orders to get ready today, ready pickups not collected, blocked payouts,
// disputes needing a reply, active holds and unanswered reviews. Every test uses a fresh seller id
// and seeds another seller's row beside it (never counted), and every time is in late 1999 or
// January 2000, so each count is exact.

const NOW = Temporal.Instant.from('2000-01-10T00:00:00Z');
const STALE = NOW.subtract({ hours: 48 });
const MS = { milliseconds: 1 } as const;
const CURRENCY = { AU: 'AUD', ZZ: 'JPY' } as const;
let sequence = 0;
const nextRef = () => `acct_tasks_${process.pid}_${(sequence += 1)}_${Date.now()}`;
const date = (instant: Temporal.Instant) => new Date(instant.epochMilliseconds);

describe.each(TEST_MARKETS)('dashboard seller tasks in market %s (database)', (code) => {
  const market = marketOf(code);
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  const live = new AbortController().signal;
  let db: Persistence;
  let orders: PrismaOrderRepository;
  let accounts: PrismaConnectedAccountStore;
  let holds: PrismaPayoutHoldRepository;
  let disputes: PrismaDisputeRepository;
  let ordering: PrismaWorkQueueCountReader;
  let payments: PrismaPaymentsWorkQueueCountReader;
  let commission: PrismaCommissionPayoutsWorkQueueCountReader;
  let reviews: PrismaReviewsWorkQueueCountReader;

  beforeAll(() => {
    db = createPersistence({ databaseUrl: dashboardSellerTasksTestDatabaseUrl() });
    orders = new PrismaOrderRepository(db.service);
    accounts = new PrismaConnectedAccountStore(db.service);
    holds = new PrismaPayoutHoldRepository(db.service);
    disputes = new PrismaDisputeRepository(db.service);
    ordering = new PrismaWorkQueueCountReader(db.service);
    payments = new PrismaPaymentsWorkQueueCountReader(db.service);
    commission = new PrismaCommissionPayoutsWorkQueueCountReader(db.service);
    reviews = new PrismaReviewsWorkQueueCountReader(db.service);
  });
  afterAll(() => db.close());

  const write = async <T>(work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(market, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const read = async <T = WorkQueueCount>(work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(market, async () => ok(await work()), {
      readOnly: true,
    });
    if (!result.ok) throw new Error('read failed');
    return result.value;
  };

  interface Placed {
    readonly method?: 'instant' | 'same_day' | 'pickup' | 'scheduled';
    readonly window?: { readonly start: Temporal.Instant; readonly end: Temporal.Instant };
    readonly prep?: number | null;
    /** Written after placement, as the fulfilment units would. */
    readonly later?: Record<string, unknown>;
  }

  /** One paid seller order of `sellerId`, paid at `paidAt`. */
  const sellerOrder = async (sellerId: Id<'Seller'>, paidAt: Temporal.Instant, placed: Placed) => {
    const orderId = ids.next<'Order'>();
    const sellerOrderId = ids.next<'SellerOrder'>();
    const currency = CURRENCY[code];
    const order: OrderState = {
      id: orderId,
      reference: testReference(),
      marketId: market.marketId,
      accountId: ids.next<'Account'>(),
      status: 'confirmed',
      cancelReason: null,
      paymentState: 'captured',
      total: money(1000n, currency),
      reservationId: ids.next<'Reservation'>(),
      stripeIdempotencyKey: `checkout-${orderId}`,
      stripePaymentIntentId: `pi_${orderId.replaceAll('-', '')}`,
      paymentExpiresAt: paidAt.add({ minutes: 30 }),
      createdAt: paidAt,
      confirmedAt: paidAt,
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
          deliveryMethod: placed.method ?? 'instant',
          deliveryWindow: placed.window ?? null,
          readyAt: null,
          readyPrepMinutes: placed.prep === undefined ? 30 : placed.prep,
          acceptedAt: paidAt,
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
    await write(async () => {
      await orders.insert(market, order);
      if (placed.later !== undefined) {
        await db.service.tx(market).orderingSellerOrder.updateMany({
          where: { marketId: market.marketId, id: sellerOrderId },
          data: placed.later,
        });
      }
    });
  };

  it("counts the seller's late orders by the admin rule, never another seller's", async () => {
    const seller = ids.next<'Seller'>();
    const paid = NOW.subtract({ hours: 6 });
    await sellerOrder(seller, paid, { prep: 30 }); // ready-by 5h30 ago: late, overdue, the oldest
    await sellerOrder(seller, NOW.subtract({ minutes: 45 }), { prep: 30 }); // 15 min late
    await sellerOrder(seller, NOW.subtract({ minutes: 30 }), { prep: 30 }); // due now: not late
    await sellerOrder(seller, paid, {
      method: 'scheduled',
      window: { start: NOW.subtract({ hours: 3 }), end: NOW.subtract({ hours: 2 }) },
      later: {
        fulfilment: 'shipped',
        carrier: 'Courier',
        shippedAt: date(NOW.subtract({ hours: 4 })),
      },
    }); // scheduled, shipped, not delivered by its window end: late, not overdue
    await sellerOrder(ids.next<'Seller'>(), paid, { prep: 30 }); // another seller: never counted

    expect(
      await read(() =>
        ordering.sellerLateOrders(market, seller, NOW, NOW.subtract({ hours: 3 }), live),
      ),
    ).toEqual({ count: 3, overdue: 1, oldestAt: paid.add({ minutes: 30 }) });
  });

  it("counts the orders to get ready on the seller's day, none late, none ready", async () => {
    const seller = ids.next<'Seller'>();
    const dayStart = NOW.subtract({ hours: 10 });
    const dayEnd = NOW.add({ hours: 14 });
    const first = NOW.subtract({ hours: 2 });
    await sellerOrder(seller, first, { prep: 180 }); // ready-by in 1 hour: counted, the oldest
    await sellerOrder(seller, NOW.subtract({ minutes: 30 }), { method: 'pickup', prep: 30 }); // due now
    await sellerOrder(seller, NOW.subtract({ hours: 1 }), {
      method: 'scheduled',
      window: { start: NOW.add({ hours: 4 }), end: NOW.add({ hours: 6 }) },
    }); // window later today: counted
    await sellerOrder(seller, NOW.subtract({ hours: 1 }), {
      method: 'scheduled',
      window: { start: dayStart.subtract(MS), end: NOW.add({ hours: 1 }) },
    }); // window started yesterday: not today's
    await sellerOrder(seller, NOW.subtract({ hours: 1 }), {
      method: 'scheduled',
      window: { start: dayEnd, end: dayEnd.add({ hours: 2 }) },
    }); // window tomorrow: not counted
    await sellerOrder(seller, NOW.subtract({ hours: 1 }), { prep: 2880 }); // due tomorrow
    await sellerOrder(seller, NOW.subtract({ hours: 2 }), { prep: 30 }); // late: the late queue's
    await sellerOrder(seller, NOW.subtract({ hours: 1 }), {
      prep: 180,
      later: { readyAt: date(NOW.subtract({ minutes: 5 })) },
    }); // marked ready: done
    await sellerOrder(seller, NOW.subtract({ hours: 1 }), { prep: null }); // no promise
    await sellerOrder(ids.next<'Seller'>(), first, { prep: 180 }); // another seller
    // The edges of the day: a window starting exactly at the day start is today's; a ready-by
    // exactly at the day end is tomorrow's, one a millisecond before it is today's (the oldest).
    await sellerOrder(seller, NOW.subtract({ hours: 1 }), {
      method: 'scheduled',
      window: { start: dayStart, end: NOW.add({ hours: 1 }) },
    }); // counted
    await sellerOrder(seller, dayEnd.subtract({ hours: 48 }), { prep: 2880 }); // not counted
    const edge = dayEnd.subtract({ hours: 48 }).subtract(MS);
    await sellerOrder(seller, edge, { prep: 2880 }); // counted, paid first

    expect(
      await read(() => ordering.sellerToShipToday(market, seller, NOW, dayStart, dayEnd, live)),
    ).toEqual({ count: 5, overdue: 0, oldestAt: edge });
  });

  it('counts the ready pickups not collected, overdue by their ready time', async () => {
    const seller = ids.next<'Seller'>();
    const paid = NOW.subtract({ hours: 100 });
    const oldest = STALE.subtract({ hours: 20 });
    const pickup = (readyAt: Temporal.Instant | null, later: Record<string, unknown> = {}) =>
      sellerOrder(seller, paid, {
        method: 'pickup',
        later: { ...(readyAt === null ? {} : { readyAt: date(readyAt) }), ...later },
      });
    await pickup(oldest); // overdue, the oldest
    await pickup(STALE.subtract(MS)); // overdue
    await pickup(STALE); // counted, not overdue
    await pickup(null); // not ready yet: not counted
    await pickup(STALE, {
      fulfilment: 'delivered',
      shippedAt: date(NOW),
      deliveredAt: date(NOW),
    }); // collected: not counted
    await sellerOrder(seller, paid, { later: { readyAt: date(oldest) } }); // not a pickup
    await sellerOrder(ids.next<'Seller'>(), paid, {
      method: 'pickup',
      later: { readyAt: date(oldest) },
    }); // another seller

    expect(await read(() => ordering.sellerPickupsUncollected(market, seller, STALE))).toEqual({
      count: 3,
      overdue: 2,
      oldestAt: oldest,
    });
  });

  it('counts the orders waiting for the seller, overdue past their acceptance deadline', async () => {
    const seller = ids.next<'Seller'>();
    const waiting = (paidAt: Temporal.Instant, deadline: Temporal.Instant | null) =>
      sellerOrder(seller, paidAt, {
        later: { acceptedAt: null, ...(deadline === null ? {} : { acceptBy: date(deadline) }) },
      });
    const oldest = NOW.subtract({ hours: 30 });
    await waiting(oldest, NOW.subtract({ hours: 1 })); // overdue, the oldest
    await waiting(NOW.subtract({ hours: 5 }), NOW); // overdue: the deadline is now
    await waiting(NOW.subtract({ hours: 2 }), NOW.add({ hours: 1 })); // counted, not overdue
    await waiting(NOW.subtract({ hours: 1 }), null); // no deadline: counted, not overdue
    await sellerOrder(seller, oldest, {}); // accepted: not counted
    await sellerOrder(seller, oldest, {
      later: { acceptedAt: null, cancelledAt: date(NOW), cancelKind: 'expired' },
    }); // expired: not counted
    await sellerOrder(ids.next<'Seller'>(), oldest, { later: { acceptedAt: null } }); // another seller

    expect(await read(() => ordering.sellerAwaitingAcceptance(market, seller, NOW))).toEqual({
      count: 4,
      overdue: 2,
      oldestAt: oldest,
    });
  });

  it("groups the seller's waiting orders by method for the ring, those past their deadline left out", async () => {
    const reader = new PrismaWaitingOrdersReader(db.service);
    const seller = ids.next<'Seller'>();
    const other = ids.next<'Seller'>();
    const waiting = (
      sellerId: Id<'Seller'>,
      method: 'instant' | 'pickup',
      paidAt: Temporal.Instant,
      deadline: Temporal.Instant | null,
      later: Record<string, unknown> = {},
    ) =>
      sellerOrder(sellerId, paidAt, {
        method,
        later: {
          acceptedAt: null,
          ...(deadline === null ? {} : { acceptBy: date(deadline) }),
          ...later,
        },
      });
    const paid = NOW.subtract({ hours: 2 });
    const soon = NOW.add({ minutes: 5 });
    await waiting(seller, 'instant', paid, soon);
    await waiting(seller, 'instant', paid.add({ hours: 1 }), NOW.add({ minutes: 25 }));
    await waiting(seller, 'instant', NOW.subtract(MS), NOW); // the deadline is now: left out
    await waiting(seller, 'pickup', paid, null); // no deadline: waits
    await waiting(seller, 'pickup', NOW.subtract(MS), null, {
      cancelledAt: date(NOW),
      cancelKind: 'seller-rejected',
      rejectReason: 'closed',
    }); // rejected
    await sellerOrder(seller, NOW, {}); // accepted
    await waiting(seller, 'pickup', NOW.subtract(MS), null, {
      fulfilment: 'shipped',
      carrier: 'Courier',
      shippedAt: date(NOW),
    });
    const unpaid = paid.add({ minutes: 7 });
    await waiting(seller, 'pickup', unpaid, null);
    await write(async () => {
      const changed = await db.service.tx(market).orderingOrder.updateMany({
        where: { marketId: code, createdAt: date(unpaid) },
        data: { status: 'pending-payment', paymentState: 'none', confirmedAt: null },
      });
      expect(changed.count).toBe(1);
    }); // its order is not confirmed
    await waiting(other, 'instant', NOW, NOW.add({ minutes: 1 })); // another seller's

    const read = (sellerId: Id<'Seller'>) =>
      db.unitOfWork.run(market, async () => ok(await reader.ofSeller(market, sellerId, NOW)), {
        readOnly: true,
      });
    const own = await read(seller);
    if (!own.ok) throw new Error('read failed');
    expect([...own.value].sort((a, b) => a.method.localeCompare(b.method))).toEqual([
      { method: 'instant', count: 2, nearestAcceptBy: soon, newestPaidAt: paid.add({ hours: 1 }) },
      { method: 'pickup', count: 1, nearestAcceptBy: null, newestPaidAt: paid },
    ]);
    expect(await read(ids.next<'Seller'>())).toEqual(ok([]));

    // The Counter screen lists the same orders, the nearest deadline first.
    const counter = (sellerId: Id<'Seller'>, limit = 50) =>
      db.unitOfWork.run(
        market,
        async () => ok(await reader.counterOf(market, sellerId, NOW, limit)),
        { readOnly: true },
      );
    const listed = await counter(seller);
    if (!listed.ok) throw new Error('read failed');
    expect(listed.value.waiting).toBe(3);
    expect(listed.value.orders.map(({ method, acceptBy }) => [method, acceptBy])).toEqual([
      ['instant', soon],
      ['instant', NOW.add({ minutes: 25 })],
      ['pickup', null],
    ]);
    // Exactly these fields: no customer, address, note or amount leaves the store.
    expect(listed.value.orders[0]).toEqual({
      sellerOrderId: expect.any(String) as string,
      reference: expect.stringMatching(/^MP-[0-9A-Z]{4}-[0-9A-Z]{4}-1$/) as string,
      method: 'instant',
      acceptBy: soon,
      lines: [
        {
          offerId: expect.any(String) as string,
          variantId: expect.any(String) as string,
          quantity: 1,
        },
      ],
    });
    expect(await counter(seller, 1)).toMatchObject({
      value: { waiting: 3, orders: [{ acceptBy: soon }] },
    });
    expect(await counter(other)).toMatchObject({ value: { waiting: 1, orders: [{}] } });
    expect(await counter(ids.next<'Seller'>())).toEqual(ok({ waiting: 0, orders: [] }));
  });

  it("answers 1 for the seller's restricted or not-paying account, 0 otherwise", async () => {
    const snapshot = (ref: string, payoutsEnabled: boolean): AccountSnapshot => ({
      id: ref,
      metadataMarketId: code,
      metadataSellerId: null,
      detailsSubmitted: true,
      transfersActive: payoutsEnabled,
      payoutsEnabled,
      requirementsDue: payoutsEnabled ? 0 : 1,
      requirementsPastDue: false,
      disabledReason: null,
      payoutScheduleInterval: 'daily',
      externalAccountCount: 1,
      defaultExternalAccountId: null,
    });
    const account = async (status: AccountStatus | null, payoutsEnabled: boolean) => {
      const sellerId = randomUUID() as Id<'Seller'>;
      const at = Temporal.Instant.from('1999-12-01T00:00:00Z');
      await write(async () => {
        await accounts.insert(market, sellerId, at.subtract({ hours: 1 }));
        if (status === null) return;
        const ref = nextRef();
        await accounts.linkRef(market, sellerId, ref, at.subtract({ minutes: 30 }));
        expect(
          await accounts.applyRead(market, sellerId, snapshot(ref, payoutsEnabled), status, at),
        ).toBe(true);
      });
      return { sellerId, at };
    };
    const restricted = await account('restricted', true);
    expect(await read(() => payments.sellerPayoutsBlocked(market, restricted.sellerId))).toEqual({
      count: 1,
      overdue: 0,
      oldestAt: restricted.at,
    });
    const pending = await account('pending', false);
    expect((await read(() => payments.sellerPayoutsBlocked(market, pending.sellerId))).count).toBe(
      1,
    );
    const notStarted = await account(null, false);
    expect(
      (await read(() => payments.sellerPayoutsBlocked(market, notStarted.sellerId))).count,
    ).toBe(1);
    const enabled = await account('enabled', true);
    expect(await read(() => payments.sellerPayoutsBlocked(market, enabled.sellerId))).toEqual({
      count: 0,
      overdue: 0,
      oldestAt: null,
    });
    const none = randomUUID() as Id<'Seller'>;
    expect((await read(() => payments.sellerPayoutsBlocked(market, none))).count).toBe(0);
  });

  it("counts the disputes of the seller's orders that need a reply, and the active holds", async () => {
    const seller = ids.next<'Seller'>();
    const other = ids.next<'Seller'>();
    const opened = Temporal.Instant.from('1999-12-15T00:00:00Z');
    /** One dispute case, held on one seller order of `sellerId` (two for `twoOrders`). */
    const dispute = async (
      sellerId: Id<'Seller'>,
      evidenceDueBy: Temporal.Instant | null,
      bucket: 'needs-response' | 'under-review' = 'needs-response',
      twoOrders = false,
      sellerLeadDays: number | null = 3,
    ) => {
      const disputeId = randomUUID() as Id<'Dispute'>;
      const c: DisputeCase = {
        disputeId,
        orderId: randomUUID() as Id<'Order'>,
        providerDisputeId: 'dp_tasks',
        amount: money(2000n, CURRENCY[code]),
        status: bucket === 'needs-response' ? 'needs_response' : 'under_review',
        inquiry: false,
        closed: false,
        outcome: null,
        reason: 'fraudulent',
        evidenceDueBy,
        sellerLeadDays,
        fundsWithdrawn: false,
        fundsWithdrawnAt: null,
        fundsReinstated: false,
        fundsReinstatedAt: null,
        openedAt: opened,
        closedAt: null,
        bucket,
        lastSyncedVersion: 1,
        createdAt: opened,
        updatedAt: opened,
      };
      await write(async () => {
        expect(await disputes.insert(market, c)).toBe(true);
        for (let n = 0; n < (twoOrders ? 2 : 1); n += 1) {
          expect(
            await holds.insertIfAbsent(market, {
              id: ids.next<'PayoutHold'>(),
              sellerId,
              sellerOrderId: ids.next<'SellerOrder'>(),
              reason: 'dispute',
              origin: 'system',
              sourceRef: disputeId,
              placedBy: null,
              placedAt: opened,
              releasedAt: null,
              releasedBy: null,
              releaseReason: null,
            }),
          ).toBe(true);
        }
      });
    };
    const nearest = NOW.subtract({ hours: 30 });
    await dispute(seller, nearest, 'needs-response', true); // two holds, one dispute
    await dispute(seller, nearest);
    await dispute(seller, nearest, 'needs-response', false, 5); // the same date, other lead days
    await dispute(seller, NOW, 'needs-response', false, null); // stored by the release before
    await dispute(seller, null); // no deadline: still counted
    await dispute(seller, NOW.subtract({ hours: 40 }), 'under-review'); // another bucket
    await dispute(other, NOW.subtract({ hours: 50 })); // another seller

    const dates = await read(() => commission.sellerDisputesNeedingReply(market, seller));
    expect(dates).toHaveLength(4);
    expect(dates).toEqual(
      expect.arrayContaining([
        { evidenceDueBy: nearest, leadDays: 3, count: 2 },
        { evidenceDueBy: nearest, leadDays: 5, count: 1 },
        { evidenceDueBy: NOW, leadDays: null, count: 1 },
        { evidenceDueBy: null, leadDays: 3, count: 1 },
      ]),
    );
    // The holds of those disputes are the seller's active holds too (7 of them, all old).
    expect(await read(() => commission.sellerPayoutHolds(market, seller, STALE))).toEqual({
      count: 7,
      overdue: 7,
      oldestAt: opened,
    });
    const fresh = ids.next<'Seller'>();
    expect(await read(() => commission.sellerDisputesNeedingReply(market, fresh))).toEqual([]);
  });

  it("counts the seller's published reviews without the shop's published reply", async () => {
    const seller = ids.next<'Seller'>();
    const tx = () => db.service.tx(market);
    /** One review of `sellerId`, published at `at`, with a reply in `reply` (or none). */
    const review = async (
      sellerId: Id<'Seller'>,
      at: Temporal.Instant,
      status: 'published' | 'held' = 'published',
      reply: 'published' | 'hidden' | null = null,
    ) => {
      const reviewId = ids.next<'ProductReview'>();
      await write(async () => {
        await tx().reviewsProductReview.create({
          data: {
            id: reviewId,
            marketId: market.marketId,
            tenantId: market.tenantId,
            accountId: null,
            productId: ids.next<'Product'>(),
            offerId: ids.next<'Offer'>(),
            sellerId,
            rating: 4,
            locale: 'en',
            anonymous: false,
            status,
            createdAt: date(at),
            publishedAt: status === 'published' ? date(at) : null,
            lastPurchaseAt: date(at),
          },
        });
        if (reply !== null) {
          await tx().reviewsReply.create({
            data: {
              id: ids.next<'Reply'>(),
              marketId: market.marketId,
              tenantId: market.tenantId,
              reviewId,
              sellerId,
              body: 'Thank you',
              status: reply,
              createdAt: date(at.add({ hours: 1 })),
            },
          });
        }
      });
    };
    const stale = NOW.subtract({ hours: 7 * 24 });
    const oldest = stale.subtract({ hours: 24 });
    await review(seller, oldest); // overdue, the oldest
    await review(seller, stale.subtract(MS)); // overdue
    await review(seller, stale); // counted, not overdue
    await review(seller, NOW.subtract({ hours: 1 }), 'published', 'hidden'); // hidden reply
    await review(seller, oldest.subtract({ hours: 1 }), 'published', 'published'); // answered
    await review(seller, oldest.subtract({ hours: 2 }), 'held'); // not published
    await review(ids.next<'Seller'>(), oldest.subtract({ hours: 3 })); // another seller

    expect(await read(() => reviews.sellerUnanswered(market, seller, stale))).toEqual({
      count: 4,
      overdue: 2,
      oldestAt: oldest,
    });
  });

  it('counts the held and reported reviews of the Market, each review once', async () => {
    const tx = () => db.service.tx(market);
    const stale = NOW.subtract({ hours: 48 });
    const before = {
      held: await read(() => reviews.moderationHeld(market, stale)),
      reported: await read(() => reviews.moderationReported(market, stale)),
      disputed: await read(() => reviews.moderationDisputed(market, NOW)),
    };
    const review = async (
      status: string,
      at: Temporal.Instant,
      reports: readonly ('open' | 'dismissed')[] = [],
      checkDueAt: Temporal.Instant | null = null,
    ) => {
      const reviewId = ids.next<'ProductReview'>();
      await write(async () => {
        await tx().reviewsProductReview.create({
          data: {
            id: reviewId,
            marketId: market.marketId,
            tenantId: market.tenantId,
            accountId: null,
            productId: ids.next<'Product'>(),
            offerId: ids.next<'Offer'>(),
            sellerId: ids.next<'Seller'>(),
            rating: 2,
            locale: 'en',
            anonymous: false,
            status,
            createdAt: date(at),
            checkDueAt: checkDueAt === null ? null : date(checkDueAt),
            publishedAt: status === 'published' ? date(at) : null,
            lastPurchaseAt: date(at),
          },
        });
        for (const reportStatus of reports) {
          await tx().reviewsReport.create({
            data: {
              id: ids.next<'Report'>(),
              marketId: market.marketId,
              tenantId: market.tenantId,
              reviewId,
              reporterAccountId: ids.next<'Account'>(),
              reasonCode: 'spam',
              status: reportStatus,
              createdAt: date(at),
            },
          });
        }
      });
    };
    await review('held', stale.subtract({ hours: 1 })); // overdue
    await review('held', NOW.subtract({ hours: 1 })); // fresh
    await review('removed', stale.subtract({ hours: 5 })); // not held
    await review('published', stale.subtract({ hours: 2 }), ['open', 'open']); // overdue, once
    await review('published', NOW.subtract({ hours: 1 }), ['open']); // fresh
    await review('published', stale.subtract({ hours: 9 }), ['dismissed']); // no open report
    await review('removed', stale.subtract({ hours: 9 }), ['open']); // already actioned
    // Disputed by the shop: a queue of its own, by the time each is to be checked by.
    await review('held', stale.subtract({ hours: 9 }), ['open'], NOW.subtract({ hours: 1 }));
    await review('held', stale.subtract({ hours: 9 }), ['open'], NOW.add({ hours: 1 }));

    const disputed = await read(() => reviews.moderationDisputed(market, NOW));
    expect([
      disputed.count - before.disputed.count,
      disputed.overdue - before.disputed.overdue,
    ]).toEqual([2, 1]);
    const held = await read(() => reviews.moderationHeld(market, stale));
    expect([held.count - before.held.count, held.overdue - before.held.overdue]).toEqual([2, 1]);
    const reported = await read(() => reviews.moderationReported(market, stale));
    expect([
      reported.count - before.reported.count,
      reported.overdue - before.reported.overdue,
    ]).toEqual([2, 1]);
  });
});
