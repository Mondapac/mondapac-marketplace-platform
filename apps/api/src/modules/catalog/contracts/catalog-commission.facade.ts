import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { CatalogBatchTooLarge, CatalogValidationFailed } from './catalog.facade';

/** A platform category that can hold products, as the commission settings show it. */
export interface CommissionCategory {
  readonly id: Id<'Category'>;
  /** Itself, then each category above it, the root last: the same path a product in it counts by. */
  readonly path: readonly Id<'Category'>[];
  /** In the Market's default language; null while the category is hidden from buyers. */
  readonly name: string | null;
}

/** An Offer with the categories it counts in, as `offerCategoryPaths` answers them; empty: in none. */
export interface CommissionOffer {
  readonly offerId: Id<'Offer'>;
  readonly productId: Id<'Product'>;
  readonly sellerId: Id<'Seller'>;
  readonly path: readonly Id<'Category'>[];
  /**
   * The published revision that brought the product into this category, however often it was edited since;
   * categories merged with each other count as one. Null: none, or too long ago to look for.
   */
  readonly categorySince: Id<'ProductRevision'> | null;
  /** The seller itself wrote that revision, and the category is still the one it named. */
  readonly chosenBySeller: boolean;
}

export interface CommissionOffersPage {
  /** In the order of their ids. */
  readonly offers: readonly CommissionOffer[];
  /** Ask the next page after this one; null: that was the last. */
  readonly next: Id<'Offer'> | null;
}

/**
 * What `commission-payouts` asks about categories, to count a commission difference per category (ADR-0077).
 * Ids and the names a buyer sees, no price. Rule `anonymous`: a buyer's checkout, a seller's estimate and an
 * admin's page ask with their own context; `commissionOffers` alone names sellers and has the rule `system`.
 * Not exposed over HTTP.
 */
export interface CatalogCommissionFacade {
  /**
   * Per Offer (at most 200) the categories it counts in: the primary one of its product's published
   * revision, then each one above it, the root last, by the tree of the claim rules: a merged category
   * counts as the one it was merged into, an archived one is left out, a hidden one counts. Empty when the
   * primary one itself is archived. An Offer without a published primary category is absent.
   */
  offerCategoryPaths(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Offer'>, readonly Id<'Category'>[]>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  >;

  /** Every active or hidden platform category of the Market, siblings in the admin's order. */
  commissionCategories(
    context: CallContext,
  ): Promise<
    Result<
      readonly CommissionCategory[],
      AccessDenied | { readonly code: 'catalog.categories-unavailable' }
    >
  >;

  /** Every Offer that is not deleted, on sale or not, a page at a time. Rule `system`. */
  commissionOffers(
    context: CallContext,
    after: Id<'Offer'> | null,
  ): Promise<Result<CommissionOffersPage, AccessDenied>>;
}

export const CATALOG_COMMISSION_FACADE = Symbol('CATALOG_COMMISSION_FACADE');
