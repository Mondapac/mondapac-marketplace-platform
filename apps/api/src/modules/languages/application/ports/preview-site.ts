import type { MarketContext } from '@mondapac/shared-kernel';

/**
 * The origin of the Market's buyer site that a preview link opens (the first of the Market's
 * `allowedOrigins.customer`), or null when the Market lists none.
 */
export interface PreviewSite {
  originOf(market: MarketContext): string | null;
}

export const PREVIEW_SITE = Symbol('PREVIEW_SITE');
