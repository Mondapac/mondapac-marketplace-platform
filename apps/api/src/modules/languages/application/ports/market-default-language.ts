import type { MarketContext } from '@mondapac/shared-kernel';

/**
 * The Market's default language (`defaultLocale` of its configuration, ADR-0057 decision 4): part
 * of the Market's identity, always Published, never turned off and never a row.
 */
export interface MarketDefaultLanguage {
  defaultLanguage(market: MarketContext): string;
}

export const MARKET_DEFAULT_LANGUAGE = Symbol('MARKET_DEFAULT_LANGUAGE');
