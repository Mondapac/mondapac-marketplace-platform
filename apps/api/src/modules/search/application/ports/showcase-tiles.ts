import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { ShowcaseBrandCard, ShowcaseCategory } from '../../../catalog';

/**
 * The brand and category facts of brand and category showcases (showcases phase 1), from catalog,
 * with the caller's context unchanged (a request, or the system actor of the health job). Each is
 * `null` when the read was refused or failed: the showcase is then left out (never a tile that
 * was not checked).
 */
export interface ShowcaseTiles {
  /** The active brands among `brandIds` (at most 24) with a live product, in the asked order. */
  brandCards(
    context: CallContext,
    brandIds: readonly string[],
  ): Promise<readonly ShowcaseBrandCard[] | null>;

  /** The active brand of each live product among `productIds` (at most 200). */
  brandsOfProducts(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<ReadonlyMap<Id<'Product'>, Id<'Brand'>> | null>;

  /**
   * The products an admin picked for this product's page (related products phase 5), in the
   * admin's order: published, not paused ones only; none for a product a buyer cannot open.
   */
  pickedProducts(
    context: CallContext,
    productId: Id<'Product'>,
  ): Promise<readonly Id<'Product'>[] | null>;

  /**
   * The live public category tree, names in `language` where the category has one, else (or when
   * null) in the Market's default locale.
   */
  categories(
    context: CallContext,
    language: string | null,
  ): Promise<readonly ShowcaseCategory[] | null>;
}

export const SHOWCASE_TILES = Symbol('SHOWCASE_TILES');
