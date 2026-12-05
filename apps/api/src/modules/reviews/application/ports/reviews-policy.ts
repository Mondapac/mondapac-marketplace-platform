import type { MarketContext } from '@mondapac/shared-kernel';
import type { TextRules } from '../../domain/text-checks';

/**
 * When a review goes live (reviews v2 phase 0). `publish-clean`: a review the automatic checks pass
 * publishes at once, a flagged one is held (the default, today's behaviour); `hold-text`: every
 * review with a title or text is held, star-only ones publish; `hold-all`: every review is held.
 * The same rule for every star: never by rating.
 */
export type PublishMode = 'publish-clean' | 'hold-text' | 'hold-all';

/**
 * The Market's review settings: Market config `reviews` with the live settings an admin changed
 * laid over it (reviews v2 phase 0), all in whole units. The live part is filled by
 * `activeSettings`; the policy alone answers today's behaviour (status `on`, everything on).
 */
export interface ReviewsSettings {
  /**
   * The Market's status as the caller meets it: `on`, or `read-only` (published reviews are shown,
   * nothing new is written). `off`, `internal` for a non-team caller and the emergency stop never
   * reach a use case: they are `reviews.disabled`.
   */
  readonly status: 'on' | 'read-only';
  /** Buyers may review products; may rate sellers (each its own switch; writes only). */
  readonly productReviews: boolean;
  readonly sellerRatings: boolean;
  readonly publishMode: PublishMode;
  /** A store may reply to a review; may report a review to the moderators. */
  readonly sellerReply: boolean;
  readonly sellerReport: boolean;
  /** A buyer may review or rate this many days after the seller order's delivery. */
  readonly reviewWindowDays: number;
  /** A review may be edited this many days after it was first submitted. */
  readonly editWindowDays: number;
  /** Rated seller orders needed before a seller summary is meant to be shown. */
  readonly sellerRatingMinCount: number;
  /** Product reviews plus seller ratings one account may write in 24 hours. */
  readonly maxSubmissionsPerAccountPerDay: number;
  /** Helpful votes one account may cast in 24 hours. */
  readonly maxHelpfulVotesPerAccountPerDay: number;
  readonly titleMaxLength: number;
  readonly bodyMaxLength: number;
  /** A seller may edit its reply this many days after writing it. */
  readonly replyEditWindowDays: number;
  readonly replyMaxLength: number;
  /** Reviews per public page. */
  readonly pageSize: number;
  readonly defaultLocale: string;
  readonly supportedLocales: readonly string[];
  readonly textRules: TextRules;
}

export interface ReviewsPolicy {
  /** Null when the Market has no review settings: reviews are unavailable (fail closed). */
  settings(market: MarketContext): ReviewsSettings | null;
}

export const REVIEWS_POLICY = Symbol('REVIEWS_POLICY');
