import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { WorkQueueCount } from '../../../../platform/work-queue/work-queue-count';
import type { OrdersInProgress } from '../../domain/fulfilment-stage';

/**
 * How far back the failed-payment queue looks (dashboards upgrade, phase 1; product owner,
 * 22 Nov 2026): 24 hours. A failed payment has no handled state, so the queue is a rolling window.
 * A Market setting later (future-enhancements register).
 */
export const FAILED_PAYMENT_WINDOW_HOURS = 24;

/**
 * The cancellations that mean the buyer's payment failed (the card, or the provider). The partial
 * index `orders_market_id_cancelled_at_failed_payment_idx` names the same list: change both together,
 * or the count falls back to a scan of every order.
 */
export const FAILED_PAYMENT_REASONS = ['payment-failed', 'provider-failed'] as const;

export const WORK_QUEUE_COUNT_READER = Symbol('ORDERING_WORK_QUEUE_COUNT_READER');

/**
 * The counts behind the dashboard's ordering queues (dashboards upgrade, phase 1). Each method is
 * a few counts over `ordering.seller_orders` or `ordering.refunds`, never a page read and counted.
 */
export interface WorkQueueCountReader {
  /**
   * The paid seller orders past their promise at `now` (design section 2, per delivery method),
   * using the only promises an order records:
   * - scheduled: not delivered (to ship or shipped) by the end of the buyer's window. The end, not
   *   the start that the seller's ready-by uses: the buyer was promised the whole window.
   * - instant, same day, pickup: not marked ready (still to ship) by the ready-by time, the time
   *   its seller accepted it plus the frozen preparation minutes (seller accept flow; the payment
   *   time where the Market's acceptance step is off). One still waiting for its seller is not
   *   counted: its acceptance deadline is its own queue (phase 2). Once shipped, such an order
   *   carries no promise of a delivery time, so it is not counted (a delivery-by promise is a
   *   future enhancement).
   * - Not counted: orders refunded in full, and non-scheduled orders placed before the
   *   preparation minutes were frozen (null minutes: no promise; a scheduled one still counts on
   *   its window).
   * A promise exactly at `now` has not passed. `oldestAt` is the earliest promise passed;
   * `overdue` those whose promise passed before `overdueBefore`. Stops with an error, before its
   * second round of reads, once `signal` is aborted.
   */
  lateDeliveries(
    market: MarketContext,
    now: Temporal.Instant,
    overdueBefore: Temporal.Instant,
    signal: AbortSignal,
  ): Promise<WorkQueueCount>;

  /** The refunds still pending at the provider; `overdue` those requested before `staleBefore`. */
  pendingRefunds(market: MarketContext, staleBefore: Temporal.Instant): Promise<WorkQueueCount>;

  /**
   * The orders cancelled because the buyer's payment failed (`payment-failed`, `provider-failed`)
   * within the window before `now`; `overdue` those cancelled before `staleBefore`, `oldestAt` the
   * earliest cancellation.
   */
  failedPayments(
    market: MarketContext,
    now: Temporal.Instant,
    staleBefore: Temporal.Instant,
  ): Promise<WorkQueueCount>;

  /**
   * Admin (seller accept flow phase 5): every seller's paid orders still waiting for the seller's
   * answer, the rule of {@link sellerAwaitingAcceptance}. Overdue: the acceptance deadline
   * (`accept_by`) is at or before `now` (the expiry job cancels them at its next run); `oldestAt`
   * the nearest deadline, so the row can say "Due in".
   */
  awaitingAcceptance(market: MarketContext, now: Temporal.Instant): Promise<WorkQueueCount>;

  /**
   * Admin (seller accept flow phase 5): every seller's ready pickups not collected yet, the rule of
   * {@link sellerPickupsUncollected}. Overdue: ready since before `staleBefore`; `oldestAt` the
   * earliest ready time.
   */
  pickupsUncollected(market: MarketContext, staleBefore: Temporal.Instant): Promise<WorkQueueCount>;

  /**
   * Admin (seller accept flow phase 5): the paid seller orders with a delivery problem
   * (`delivery_attention`: no courier found, carrier state unknown, a cancel the carrier did not
   * confirm), the Shipments list's Needs attention tab. Each one is an incident, so every item is
   * overdue; the order keeps no time the problem started, so `oldestAt` is null.
   */
  deliveryProblems(market: MarketContext): Promise<WorkQueueCount>;

  /**
   * Admin (delivery cost report): the paid seller orders whose replacement courier costs more than
   * the cap, not delivered, cancelled or refunded in full: the Cost over cap tab of the Delivery
   * costs list. None is overdue and none has a time.
   */
  costOverCap(market: MarketContext): Promise<WorkQueueCount>;

  /**
   * Admin (dashboard v3): the ORDERS at each open stage, by the very part condition of that chip
   * of the admin Orders list, so each number equals the list it opens. Only these stages: the list's
   * own counts also cover the closed ones and every order. The stages are read one after another;
   * an aborted `signal` stops before the next.
   */
  ordersInProgress(market: MarketContext, signal: AbortSignal): Promise<OrdersInProgress>;

  /**
   * Seller tasks: {@link lateDeliveries} for one seller's orders only (the same late rule).
   */
  sellerLateOrders(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
    overdueBefore: Temporal.Instant,
    signal: AbortSignal,
  ): Promise<WorkQueueCount>;

  /**
   * Seller tasks: one seller's paid orders still to get ready today and not late, so none is
   * also in {@link sellerLateOrders}. Not refunded in full, still `to-ship` and not marked ready:
   * - scheduled: the buyer's window starts within the seller's local day (`dayStart` to
   *   `dayEnd`) and has not ended at `now`;
   * - instant, same day, pickup: accepted by the seller, and the ready-by time (acceptance time
   *   plus the frozen minutes) is from `now` to the end of the seller's local day; null minutes
   *   carry no promise, and one still waiting for its seller has no ready-by time yet.
   * Nothing is overdue (an item past its promise is late instead); `oldestAt` is the earliest
   * payment time.
   */
  sellerToShipToday(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
    dayStart: Temporal.Instant,
    dayEnd: Temporal.Instant,
    signal: AbortSignal,
  ): Promise<WorkQueueCount>;

  /**
   * Seller tasks: one seller's paid pickup orders marked ready and not collected yet (still
   * `to-ship`, not refunded in full). Overdue: ready since before `staleBefore`; `oldestAt` the
   * earliest ready time.
   */
  sellerPickupsUncollected(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    staleBefore: Temporal.Instant,
  ): Promise<WorkQueueCount>;

  /**
   * Seller tasks: one seller's paid orders still waiting for the seller's answer (seller accept
   * flow: confirmed, `to-ship`, not cancelled, not accepted, not refunded in full). They have no
   * ready-by time yet, so none is also in {@link sellerLateOrders}. Overdue: the acceptance
   * deadline (`accept_by`) is at or before `now`; `oldestAt` the earliest payment time.
   */
  sellerAwaitingAcceptance(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
  ): Promise<WorkQueueCount>;
}
