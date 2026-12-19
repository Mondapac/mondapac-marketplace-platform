import type { MarketContext } from '@mondapac/shared-kernel';
import type { FooterDocument } from '../../domain/footer';

/**
 * A Market's default footer (CMS › Footer): what the Market starts from before an admin saves one,
 * and what "Reset to default" brings back. Market data (tax wording, city, payment provider), so
 * it is configuration and not core code (ADR-0003 decision 2); a Market with none gets the
 * Market-neutral built-in footer.
 */
export interface FooterDefaults {
  forMarket(market: MarketContext): FooterDocument;
}

export const FOOTER_DEFAULTS = Symbol('STOREFRONT_FOOTER_DEFAULTS');
