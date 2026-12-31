import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  ListedStripeEvent,
  StripeEventCursor,
  StripeEventFilter,
  StripeEventRerun,
  StripeEventReview,
  StripeEventSort,
  StripeEventView,
} from '../../domain/stripe-event-list';

/** The two moments the view Needs attention is made of (the dashboard's queue uses the same). */
export interface AttentionWindow {
  /** An event still waiting that was received before this needs a person. */
  readonly staleBefore: Temporal.Instant;
  /** An event given up at or after this needs a person. */
  readonly failedSince: Temporal.Instant;
}

/**
 * The stored Stripe events of one Market for the admin (accounting 1.5), and the two things an
 * admin can do: put a failed one back in the queue, and mark a refused card payment as reviewed. Runs inside the caller's unit of work.
 */
export interface StripeEventListStore {
  /** `after` (Previous/Next) needs the newest received first. */
  page(
    market: MarketContext,
    filter: StripeEventFilter,
    window: AttentionWindow,
    sort: StripeEventSort,
    offset: number,
    limit: number,
    after?: StripeEventCursor | null,
  ): Promise<readonly ListedStripeEvent[]>;
  count(market: MarketContext, filter: StripeEventFilter, window: AttentionWindow): Promise<number>;
  /** The number of every view, whatever the filter. */
  countByView(
    market: MarketContext,
    window: AttentionWindow,
  ): Promise<Readonly<Record<StripeEventView, number>>>;
  byIds(market: MarketContext, eventIds: readonly string[]): Promise<readonly ListedStripeEvent[]>;
  /** Newest first. */
  rerunsOf(market: MarketContext, eventId: string): Promise<readonly StripeEventRerun[]>;
  /**
   * Puts a failed event back in the queue, due at once, only while it is failed and still has
   * `attemptsBefore`. `attempts` goes up, past the limit of a round, and `attempts_base` becomes the
   * same: so no run of an earlier round can write an outcome, and a worker from before accounting
   * 1.5 gives the event up again instead of applying it. False when nothing was changed.
   */
  putBack(market: MarketContext, rerun: StripeEventRerun): Promise<boolean>;
  reviewOf(market: MarketContext, eventId: string): Promise<StripeEventReview | null>;
  /** False when the event was reviewed already; then nothing is stored. */
  addReview(market: MarketContext, review: StripeEventReview): Promise<boolean>;
}

export const STRIPE_EVENT_LIST_STORE = Symbol('STRIPE_EVENT_LIST_STORE');
