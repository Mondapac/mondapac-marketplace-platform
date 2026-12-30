import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { LanguageHistoryState, LanguageState } from '../../domain/market-language';
import type { DecidedBy } from '../../domain/owner-order';
import type { LanguageSurface } from '../../domain/surfaces';

/** One language a Market has added (the default language has no row). */
export interface MarketLanguageRecord {
  readonly id: Id<'MarketLanguage'>;
  readonly language: string;
  readonly state: LanguageState;
  readonly version: number;
  readonly firstPublishedAt: Temporal.Instant | null;
  readonly addedAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** One insert-only history row: who changed what, when, and the turn-off reason. */
export interface MarketLanguageHistoryEntry {
  readonly id: Id<'MarketLanguageChange'>;
  /** What was changed: the site, or one of the panels. */
  readonly surface: LanguageSurface;
  /** The id of the language's row, or of the panel's row of the language. */
  readonly languageId: Id<'MarketLanguage'> | Id<'PanelLanguage'>;
  readonly language: string;
  readonly version: number;
  readonly fromState: LanguageState | null;
  readonly toState: LanguageHistoryState;
  readonly reason: string | null;
  readonly changedAt: Temporal.Instant;
  /** The admin, or the owner's order for a language that came with the release. */
  readonly changedBy: DecidedBy;
}

/** A state change of a row, applied only while its version is still `expectedVersion`. */
export interface MarketLanguageChange {
  readonly id: Id<'MarketLanguage'>;
  readonly expectedVersion: number;
  readonly state: LanguageState;
  readonly firstPublishedAt: Temporal.Instant | null;
  readonly at: Temporal.Instant;
  readonly by: DecidedBy;
}

/**
 * The Market languages and their history (`languages.market_languages`,
 * `languages.market_language_history`), always scoped by the Market. Every write runs in the
 * caller's open read-write unit and writes its history row in the same unit.
 */
export interface MarketLanguageRepository {
  list(market: MarketContext): Promise<readonly MarketLanguageRecord[]>;
  find(market: MarketContext, language: string): Promise<MarketLanguageRecord | null>;
  /**
   * Holds the language's row at `expectedVersion` until the unit ends, so that it is not removed or
   * changed meanwhile; false when it is gone or moved already.
   */
  hold(market: MarketContext, id: Id<'MarketLanguage'>, expectedVersion: number): Promise<boolean>;
  /** Inserts a new Draft row; false when the Market already has the language (nothing written). */
  add(
    market: MarketContext,
    record: MarketLanguageRecord,
    by: DecidedBy,
    history: MarketLanguageHistoryEntry,
  ): Promise<boolean>;
  /** Changes the state; false when the row is gone or its version moved (nothing written). */
  change(
    market: MarketContext,
    change: MarketLanguageChange,
    history: MarketLanguageHistoryEntry,
  ): Promise<boolean>;
  /** Whether an admin ever removed the language, also when it was added again since. */
  everRemoved(market: MarketContext, language: string): Promise<boolean>;
  /** Deletes a Draft row at `expectedVersion`; false when it is gone or its version moved. */
  remove(
    market: MarketContext,
    id: Id<'MarketLanguage'>,
    expectedVersion: number,
    history: MarketLanguageHistoryEntry,
  ): Promise<boolean>;
  /** The newest history rows of a language on a surface first, across removed and re-added rows. */
  history(
    market: MarketContext,
    language: string,
    surface: LanguageSurface,
    limit: number,
  ): Promise<readonly MarketLanguageHistoryEntry[]>;
  /** Whether the admin ever published the language on the site, also before it was removed and re-added. */
  publishedBy(market: MarketContext, language: string, admin: Id<'Account'>): Promise<boolean>;
}

export const MARKET_LANGUAGE_REPOSITORY = Symbol('MARKET_LANGUAGE_REPOSITORY');
