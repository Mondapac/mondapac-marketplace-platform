import type { MarketContext } from '@mondapac/shared-kernel';
import type { PreviewSurface } from '../../domain/preview';

/**
 * The origin that a preview link opens: the Market's buyer site or one of its panels (the first of the
 * Market's `allowedOrigins` of that population), or null when the Market lists none.
 */
export interface PreviewSite {
  originOf(market: MarketContext, surface: PreviewSurface): string | null;
}

export const PREVIEW_SITE = Symbol('PREVIEW_SITE');
