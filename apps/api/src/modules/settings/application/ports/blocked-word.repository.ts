import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  BlockedWordAction,
  BlockedWordArea,
  BlockedWordSource,
} from '../../domain/blocked-words';

/** One live blocked word of the Market (reviews v2 phase 0, PR 1b; unified blocked words phase 2). */
export interface BlockedWordRecord {
  readonly id: Id<'ReviewsBlockedWord'>;
  /** ISO 639 language code, lower case. */
  readonly language: string;
  /** Folded: NFKC, lower case, trimmed, single inner spaces. */
  readonly word: string;
  readonly categoryId: Id<'BlockedWordCategory'>;
  readonly source: BlockedWordSource;
  /** The admin's note (1 to 500 trimmed characters), or null. */
  readonly note: string | null;
  readonly addedAt: Temporal.Instant;
  /** Null exactly for a `base` word (seeded from the Market file). */
  readonly addedBy: Id<'Account'> | null;
}

/** A word of the page's list: live, or removed (kept on its row for the Removed view). */
export interface BlockedWordRow extends BlockedWordRecord {
  readonly removedAt: Temporal.Instant | null;
}

/** One category of the Market's blocked words, archived or not. */
export interface BlockedWordCategoryRecord {
  readonly id: Id<'BlockedWordCategory'>;
  /** A starter category's code, or null for one an admin made. */
  readonly code: string | null;
  readonly names: Readonly<Record<string, string>>;
  readonly actions: Readonly<Record<BlockedWordArea, BlockedWordAction>>;
  readonly archived: boolean;
  /** 1 when made, +1 for each change (the page sends it back to change the category). */
  readonly version: number;
}

/** A category an admin makes. */
export interface NewCategory {
  readonly id: Id<'BlockedWordCategory'>;
  readonly names: Readonly<Record<string, string>>;
  readonly actions: Readonly<Record<BlockedWordArea, BlockedWordAction>>;
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'>;
}

/** A starter category to add (the seed); added only when the Market has no category of its code. */
export interface NewStarterCategory {
  readonly id: Id<'BlockedWordCategory'>;
  readonly code: string;
  readonly names: Readonly<Record<string, string>>;
  readonly actions: Readonly<Record<BlockedWordArea, BlockedWordAction>>;
  readonly at: Temporal.Instant;
}

/** The list version (the aggregate of `settings.blocked-words-changed.v1`). */
export interface BlockedWordListVersion {
  readonly id: Id<'BlockedWordList'>;
  readonly version: number;
}

/**
 * `settings.blocked_words`, `settings.blocked_word_categories` and `settings.blocked_word_lists`,
 * scoped by the Market. Writes only inside a unit of work.
 */
export interface BlockedWordRepository {
  /** The live words of the Market (not removed), by language then word. */
  listLive(market: MarketContext): Promise<readonly BlockedWordRecord[]>;
  /** How many live words the Market has in one language. */
  countLive(market: MarketContext, language: string): Promise<number>;
  /** Adds the word unless it is already live in that language; true when it was added. */
  addIfAbsent(market: MarketContext, word: BlockedWordRecord): Promise<boolean>;
  /** Removes a live word (sets who and when); false when the Market has no such live word. */
  remove(
    market: MarketContext,
    id: Id<'ReviewsBlockedWord'>,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<boolean>;
  /** True once a starter (`base`) word was ever seeded in the Market, live or removed since. */
  hasBaseWords(market: MarketContext): Promise<boolean>;
  /** Every category of the Market, archived ones included. */
  categories(market: MarketContext): Promise<readonly BlockedWordCategoryRecord[]>;
  /** Adds the starter categories the Market lacks (by code); answers how many were added. */
  addStarterCategories(
    market: MarketContext,
    categories: readonly NewStarterCategory[],
  ): Promise<number>;
  /** Every word of the Market, removed ones too, by language then word (the page's list). */
  listAll(market: MarketContext): Promise<readonly BlockedWordRow[]>;
  /** Removes the live words among `ids`; answers the ids it removed. */
  removeMany(
    market: MarketContext,
    ids: readonly Id<'ReviewsBlockedWord'>[],
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<readonly Id<'ReviewsBlockedWord'>[]>;
  /** Moves the live words among `ids` to a category; answers the ids it moved. */
  moveMany(
    market: MarketContext,
    ids: readonly Id<'ReviewsBlockedWord'>[],
    categoryId: Id<'BlockedWordCategory'>,
  ): Promise<readonly Id<'ReviewsBlockedWord'>[]>;
  /** Makes a category an admin chose to add. */
  addCategory(market: MarketContext, category: NewCategory): Promise<void>;
  /**
   * Changes a category when its version is `expectedVersion` (names and actions, and archived on or
   * off); false when the version moved on or the Market has no such category.
   */
  changeCategory(
    market: MarketContext,
    id: Id<'BlockedWordCategory'>,
    expectedVersion: number,
    change: {
      readonly names: Readonly<Record<string, string>>;
      readonly actions: Readonly<Record<BlockedWordArea, BlockedWordAction>>;
      readonly archived: boolean;
    },
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<boolean>;
  /** The list version, or null before the first change. */
  listVersion(market: MarketContext): Promise<BlockedWordListVersion | null>;
  /** Moves the list version on by one (the first change makes it 1 with the given id). */
  bumpListVersion(
    market: MarketContext,
    at: Temporal.Instant,
    firstId: Id<'BlockedWordList'>,
  ): Promise<BlockedWordListVersion>;
}

export const BLOCKED_WORD_REPOSITORY = Symbol('BLOCKED_WORD_REPOSITORY');
