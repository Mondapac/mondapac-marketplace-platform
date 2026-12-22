import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ShowcaseCountIncrement, ShowcaseCountRow } from '../../domain/showcase-count';

/**
 * `engagement.showcase_counts`: the daily impression and click counts of the showcases, in the
 * caller's Market. Aggregate numbers only; runs inside the caller's unit of work.
 */
export interface ShowcaseCountRepository {
  /**
   * Adds each increment to the row of its showcase on `day`, creating the row on the first event
   * of the day. The increments are applied in the order given.
   */
  increment(
    market: MarketContext,
    day: Temporal.PlainDate,
    at: Temporal.Instant,
    increments: readonly ShowcaseCountIncrement[],
  ): Promise<void>;

  /**
   * The Market's rows of the showcases from `from` to `to` (UTC days, both included), at most
   * `limit` of them, by showcase then day. Read-only.
   */
  daily(
    market: MarketContext,
    showcaseIds: readonly Id<'StorefrontShowcase'>[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
    limit: number,
  ): Promise<ShowcaseCountRow[]>;

  /** Deletes the Market's rows of days before `day`; answers how many went. */
  purgeBefore(market: MarketContext, day: Temporal.PlainDate): Promise<number>;
}

export const SHOWCASE_COUNT_REPOSITORY = Symbol('SHOWCASE_COUNT_REPOSITORY');
