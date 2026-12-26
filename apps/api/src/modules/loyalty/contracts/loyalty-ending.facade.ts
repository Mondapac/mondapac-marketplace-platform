import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';

/** A buyer whose points end soon. */
export interface EndingPoints {
  readonly accountId: Id<'Account'>;
  /** The usable points: all of them end. */
  readonly points: bigint;
  /** The first instant without them: the start of a day in the Market. */
  readonly endsAt: Temporal.Instant;
  /** Points end after this many months without a purchase. */
  readonly months: number;
}

export interface EndingPointsPage {
  /** What buyers call the points. */
  readonly pointsName: string;
  /** The Market's zone. */
  readonly timeZone: string;
  readonly buyers: readonly EndingPoints[];
  /** Where the next page starts, also when `buyers` is empty; null: this was the last. */
  readonly next: Id<'Account'> | null;
}

/**
 * What `notifications` asks to remind buyers before their unused points end (marketing PR 6.7). Each
 * method runs one use case with the caller's `CallContext` unchanged; rule `system`. Not exposed over
 * HTTP.
 */
export interface LoyaltyEndingFacade {
  /** The buyers whose points end within about 30 days, by account id; null while nothing ends. */
  endingSoon(
    context: CallContext,
    page: { readonly after: Id<'Account'> | null; readonly limit: number },
  ): Promise<Result<EndingPointsPage | null, { readonly code: string }>>;
  /** One of them as it is now: null when the buyer bought or used the points meanwhile. */
  endingOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<EndingPoints | null, { readonly code: string }>>;
}

/** Nest token of the {@link LoyaltyEndingFacade}, provided and exported by `LoyaltyModule`. */
export const LOYALTY_ENDING_FACADE = Symbol('LOYALTY_ENDING_FACADE');
