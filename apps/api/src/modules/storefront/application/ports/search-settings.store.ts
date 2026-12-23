import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SearchSettings } from '../../domain/search-settings';

/** One stored version of a Market's site search settings. */
export interface SearchSettingsRecord {
  readonly version: number;
  readonly settings: SearchSettings;
  readonly changedAt: Temporal.Instant;
}

/**
 * The site search settings of one Market (`storefront.search_settings_versions`, insert-only). The
 * newest row is what buyers see. Every method runs inside the caller's unit of work and is scoped
 * by the Market.
 */
export interface SearchSettingsStore {
  /** The newest version, or null before the first one. */
  latest(market: MarketContext): Promise<SearchSettingsRecord | null>;

  /** Appends the next version; false when that version already exists (a concurrent change). */
  append(
    market: MarketContext,
    record: SearchSettingsRecord & { readonly changedBy: Id<'Account'> },
  ): Promise<boolean>;
}

export const SEARCH_SETTINGS_STORE = Symbol('STOREFRONT_SEARCH_SETTINGS_STORE');
