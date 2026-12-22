import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ProductScope, ProductStatus } from '../../domain/product';

/** What the related products card shows of one product (its own or a linked one). */
export interface PickedLinkFacts {
  readonly productId: Id<'Product'>;
  readonly productCode: string;
  readonly scope: ProductScope;
  readonly status: ProductStatus;
  /** The published pause (design 4.1a) is on. */
  readonly paused: boolean;
  /** The published revision's name in the locale, else the pending one's; null without one. */
  readonly name: string | null;
}

/**
 * The store of picked related products (related products phase 5; `catalog.product_links`). Every
 * method runs in the open unit of the use case, through the Market-scoped client.
 */
export interface ProductLinksStore {
  /** The facts of these products in this Market, in no order; an unknown id is absent. */
  factsOf(
    market: MarketContext,
    ids: readonly Id<'Product'>[],
    locale: string,
  ): Promise<readonly PickedLinkFacts[]>;

  /** The products the product links to, in the order of the list. */
  linkedIdsOf(market: MarketContext, productId: Id<'Product'>): Promise<readonly Id<'Product'>[]>;

  /**
   * The linked products a buyer may see, in the order of the list: only published, not paused
   * ones; the product itself must be published and not paused too, else none.
   */
  liveLinkedIdsOf(
    market: MarketContext,
    productId: Id<'Product'>,
  ): Promise<readonly Id<'Product'>[]>;

  /**
   * Makes the product's list exactly `linked`, in that order (empty clears it). Answers the list
   * it held before. The caller runs it serializable.
   */
  replace(
    market: MarketContext,
    productId: Id<'Product'>,
    linked: readonly Id<'Product'>[],
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<readonly Id<'Product'>[]>;
}

export const PRODUCT_LINKS_STORE = Symbol('PRODUCT_LINKS_STORE');
