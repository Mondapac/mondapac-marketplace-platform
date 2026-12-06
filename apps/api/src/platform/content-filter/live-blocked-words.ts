import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../market-config/market-registry';

// The Market's live blocked words list, as each server holds it in memory (unified blocked words,
// phase 2; design section 3). `settings` owns the list (`settings.blocked_words` and its
// categories) and publishes a snapshot here whenever the list's version changes; every reader of
// the platform (the content filter, reviews, later the assistant) answers synchronously from the
// snapshot. Before the first snapshot, or for a Market whose starter list was never seeded, the
// Market file's list stands in, so no form fails because the list could not be read.
//
// The words never leave the server: no log, event or error carries one.

/** Where a category's words act (design section 2-1). */
export const BLOCKED_WORD_AREAS = ['catalogue', 'reviews', 'assistant'] as const;
export type BlockedWordArea = (typeof BLOCKED_WORD_AREAS)[number];

/**
 * What a category's words do in an area: `refuse` (a field error), `hold` (for a human, where the
 * area has a review queue; refuse where it has none, owner decision Q5) or `off`.
 */
export const BLOCKED_WORD_ACTIONS = ['refuse', 'hold', 'off'] as const;
export type BlockedWordAction = (typeof BLOCKED_WORD_ACTIONS)[number];

/** One live word with its category's action in every area. */
export interface LiveBlockedWord {
  /** Folded as stored (NFKC, lower case, trimmed). */
  readonly word: string;
  readonly actions: Readonly<Record<BlockedWordArea, BlockedWordAction>>;
}

/** The Market's list at one version. */
export interface BlockedWordsSnapshot {
  /** Changes whenever the list changes (settings' list version); equal versions, equal lists. */
  readonly version: string;
  readonly words: readonly LiveBlockedWord[];
  /**
   * False until the Market's starter list was seeded from the Market file (no starter row yet):
   * the Market file's words then still count, beside the admins' words.
   */
  readonly seeded: boolean;
}

interface Compiled {
  readonly version: string;
  /** Per area, the words whose action is not `off`: one array per version, so matchers are kept. */
  readonly terms: Readonly<Record<BlockedWordArea, readonly string[]>>;
}

const unique = (lists: readonly (readonly string[])[]): readonly string[] =>
  Object.freeze([...new Set(lists.flat())]);

/** The snapshots of every hosted Market; one instance per server. */
export class LiveBlockedWords {
  private readonly compiled = new Map<string, Compiled>();
  private readonly fallbacks = new Map<
    string,
    Readonly<Record<BlockedWordArea, readonly string[]>>
  >();

  constructor(private readonly markets: MarketRegistry) {}

  /** The version of the Market's snapshot, or null before the first one. */
  version(market: MarketContext): string | null {
    return this.compiled.get(market.marketId)?.version ?? null;
  }

  /** Takes a new snapshot; one with the version already held changes nothing. */
  publish(market: MarketContext, snapshot: BlockedWordsSnapshot): void {
    if (this.compiled.get(market.marketId)?.version === snapshot.version) return;
    const fallback = snapshot.seeded ? null : this.fallback(market);
    const terms = {} as Record<BlockedWordArea, readonly string[]>;
    for (const area of BLOCKED_WORD_AREAS) {
      const live = snapshot.words
        .filter((entry) => entry.actions[area] !== 'off')
        .map((entry) => entry.word);
      terms[area] = unique(fallback === null ? [live] : [fallback[area], live]);
    }
    this.compiled.set(market.marketId, { version: snapshot.version, terms: Object.freeze(terms) });
  }

  /**
   * The words that act in the area (refuse or hold), any language. The same array until the list
   * changes. Before the first snapshot: the Market file's list.
   */
  terms(market: MarketContext, area: BlockedWordArea): readonly string[] {
    return (this.compiled.get(market.marketId)?.terms ?? this.fallback(market))[area];
  }

  /**
   * The Market file's list (`contentFilter.blockedTerms`; for reviews also
   * `reviews.autoChecks.blockedTerms`), for a Market with no snapshot yet. A Market without the
   * sections has an empty list.
   */
  private fallback(market: MarketContext): Readonly<Record<BlockedWordArea, readonly string[]>> {
    const known = this.fallbacks.get(market.marketId);
    if (known !== undefined) return known;
    const config = this.markets.get(market.marketId);
    const base = config.contentFilter?.blockedTerms ?? [];
    const lists = Object.freeze({
      catalogue: unique([base]),
      reviews: unique([base, config.reviews?.autoChecks.blockedTerms ?? []]),
      assistant: unique([base]),
    });
    this.fallbacks.set(market.marketId, lists);
    return lists;
  }
}
