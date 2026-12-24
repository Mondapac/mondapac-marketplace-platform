import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PopupSettings } from '../../domain/popup-settings';

/** One stored version of a Market's popup settings. */
export interface PopupSettingsRecord {
  readonly version: number;
  readonly settings: PopupSettings;
  readonly changedAt: Temporal.Instant;
}

/**
 * The popup settings of one Market (`storefront.popup_settings_versions`, insert-only). The newest
 * row is what buyers get. Every method runs inside the caller's unit of work and is scoped by the
 * Market.
 */
export interface PopupSettingsStore {
  /** The newest version, or null before the first one. */
  latest(market: MarketContext): Promise<PopupSettingsRecord | null>;

  /** Appends the next version; false when that version already exists (a concurrent change). */
  append(
    market: MarketContext,
    record: PopupSettingsRecord & { readonly changedBy: Id<'Account'> },
  ): Promise<boolean>;
}

export const POPUP_SETTINGS_STORE = Symbol('STOREFRONT_POPUP_SETTINGS_STORE');
