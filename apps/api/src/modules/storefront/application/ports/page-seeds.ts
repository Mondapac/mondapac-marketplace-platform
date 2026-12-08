import type { MarketContext } from '@mondapac/shared-kernel';
import type { DefaultPlacement } from '../../domain/templates';

/**
 * The starting text of a Market's system pages (footer pages phase 1): the draft an admin first
 * opens for a legal page holds this text instead of an empty template. It is Market data (the
 * law it follows is the Market's), never served to buyers: a page goes live only when an admin
 * publishes it, and a page never published still shows "coming soon".
 */
export interface PageSeeds {
  /** The modules per slot the page's first draft starts with, or null: the template's defaults. */
  forPage(
    market: MarketContext,
    systemKey: string,
  ): Readonly<Record<string, readonly DefaultPlacement[]>> | null;
}

export const PAGE_SEEDS = Symbol('STOREFRONT_PAGE_SEEDS');
