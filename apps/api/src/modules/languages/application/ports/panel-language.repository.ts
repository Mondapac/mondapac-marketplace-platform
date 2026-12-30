import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { LanguageState } from '../../domain/market-language';
import type { DecidedBy } from '../../domain/owner-order';
import type { PanelSurface } from '../../domain/surfaces';
import type { MarketLanguageHistoryEntry } from './market-language.repository';

/**
 * When somebody looked at the panel's pages in the language: an admin who ticked it, or the check of the
 * release that brought the language, by its name in `config/language-seed`.
 */
export interface PagesSeen {
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'> | { readonly releaseCheck: string };
}

/** The state of one added language on one panel. No record: a Draft nobody has looked at. */
export interface PanelLanguageRecord {
  readonly id: Id<'PanelLanguage'>;
  readonly language: string;
  readonly surface: PanelSurface;
  readonly state: LanguageState;
  readonly version: number;
  readonly firstPublishedAt: Temporal.Instant | null;
  readonly pagesSeen: PagesSeen | null;
  readonly addedAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** A change of a row, applied only while its version is still `expectedVersion`. */
export interface PanelLanguageChange {
  readonly id: Id<'PanelLanguage'>;
  readonly expectedVersion: number;
  readonly state: LanguageState;
  readonly firstPublishedAt: Temporal.Instant | null;
  readonly pagesSeen: PanelLanguageRecord['pagesSeen'];
  readonly at: Temporal.Instant;
  readonly by: DecidedBy;
}

/**
 * The languages of the two panels (`languages.panel_languages`), always scoped by the Market. The
 * caller holds the language's own row (`MarketLanguageRepository.hold`) before it writes, so a panel
 * never gets a row for a language that is being removed.
 */
export interface PanelLanguageRepository {
  list(market: MarketContext): Promise<readonly PanelLanguageRecord[]>;
  find(
    market: MarketContext,
    language: string,
    surface: PanelSurface,
  ): Promise<PanelLanguageRecord | null>;
  /** Inserts a first row; false when there is one already (nothing written). */
  add(market: MarketContext, record: PanelLanguageRecord, by: DecidedBy): Promise<boolean>;
  /**
   * Changes a row, with its history row when the state moved; false when its version moved (nothing
   * written).
   */
  change(
    market: MarketContext,
    change: PanelLanguageChange,
    history: MarketLanguageHistoryEntry | null,
  ): Promise<boolean>;
  /** Deletes the Drafts never published of a language (it is being removed from the Market). */
  removeDrafts(market: MarketContext, language: string): Promise<void>;
}

export const PANEL_LANGUAGE_REPOSITORY = Symbol('PANEL_LANGUAGE_REPOSITORY');
