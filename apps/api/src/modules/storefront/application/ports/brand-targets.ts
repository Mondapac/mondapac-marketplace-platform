import type { CallContext } from '@mondapac/shared-kernel';

/**
 * Which brand pages a slide may open, asked of catalog through its facade with the request's
 * `CallContext`, so the answer is of the request's Market.
 */
export interface BrandTargets {
  /**
   * The page address (slug) of each of these that is active and has a live product, by id; null
   * when catalog cannot answer.
   */
  liveBrands(
    context: CallContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, string> | null>;
}

export const BRAND_TARGETS = Symbol('STOREFRONT_BRAND_TARGETS');
