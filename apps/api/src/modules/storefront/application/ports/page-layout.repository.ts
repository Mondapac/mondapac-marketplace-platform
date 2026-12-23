import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/**
 * A page's structure saved so any editor can start a page from it (page editor PR 3.1): the
 * template it was made for and the page's modules and layout (the stored JSON, read back only
 * through `readContent`). Nothing of the source page's address, SEO or live window is kept.
 */
export interface SavedPageLayout {
  readonly id: Id<'StorefrontPageLayout'>;
  readonly name: string;
  readonly templateKey: string;
  readonly placements: unknown;
  /** The stored layout; null: the page had none (one column). */
  readonly layout: unknown;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: Id<'Account'>;
}

/** Most saved layouts a Market keeps, so the "New page" list stays short. */
export const MAX_SAVED_PAGE_LAYOUTS = 50;

/** `storefront.page_layouts`: layouts are saved and deleted; a saved layout never changes. */
export interface PageLayoutRepository {
  /** Newest first, at most {@link MAX_SAVED_PAGE_LAYOUTS}. */
  list(market: MarketContext): Promise<readonly SavedPageLayout[]>;
  find(market: MarketContext, id: Id<'StorefrontPageLayout'>): Promise<SavedPageLayout | null>;
  count(market: MarketContext): Promise<number>;
  insert(market: MarketContext, layout: SavedPageLayout): Promise<void>;
  /** True when a row was deleted. */
  delete(market: MarketContext, id: Id<'StorefrontPageLayout'>): Promise<boolean>;
}

export const PAGE_LAYOUT_REPOSITORY = Symbol('STOREFRONT_PAGE_LAYOUT_REPOSITORY');
