import type { MarketContext } from '@mondapac/shared-kernel';

/**
 * The Market's buyer languages for code that must answer synchronously (catalogue text checks,
 * certification names, blog and review locales, store profile texts): a snapshot of what the
 * `languages` module holds, refreshed in the background (ADR-0057). Both answers start with the
 * Market's default language. A snapshot that has not been read yet, or a store that cannot be read,
 * answers the default language alone (the safe value). A Market this Region Stack does not host
 * throws, as the Market configuration did.
 */
export interface MarketLocales {
  /** The default, then every Draft and Published language: what texts may be written in. */
  writable(market: MarketContext): readonly string[];
  /** The default, then every Published language: what a buyer may choose or read. */
  published(market: MarketContext): readonly string[];
}

export const MARKET_LOCALES = Symbol('MARKET_LOCALES');
