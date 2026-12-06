import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** One live blocked word of the Market's buyer reviews (reviews v2 phase 0, PR 1b). */
export interface ReviewsBlockedWordRecord {
  readonly id: Id<'ReviewsBlockedWord'>;
  /** ISO 639 language code, lower case. */
  readonly language: string;
  /** Folded: NFKC, lower case, trimmed, single inner spaces. */
  readonly word: string;
  readonly addedAt: Temporal.Instant;
  readonly addedBy: Id<'Account'>;
}

/** `settings.reviews_blocked_words`, scoped by the Market. Writes only inside a unit of work. */
export interface ReviewsBlockedWordRepository {
  /** The live words of the Market (not removed), by language then word. */
  listLive(market: MarketContext): Promise<readonly ReviewsBlockedWordRecord[]>;
  /** How many live words the Market has in one language. */
  countLive(market: MarketContext, language: string): Promise<number>;
  /** Adds the word unless it is already live in that language; true when it was added. */
  addIfAbsent(market: MarketContext, word: ReviewsBlockedWordRecord): Promise<boolean>;
  /** Removes a live word (sets who and when); false when the Market has no such live word. */
  remove(
    market: MarketContext,
    id: Id<'ReviewsBlockedWord'>,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<boolean>;
}

export const REVIEWS_BLOCKED_WORD_REPOSITORY = Symbol('REVIEWS_BLOCKED_WORD_REPOSITORY');
