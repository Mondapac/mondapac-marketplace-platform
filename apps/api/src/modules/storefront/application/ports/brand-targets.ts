import type { CallContext } from '@mondapac/shared-kernel';

/**
 * Which brands a slide may open, asked of catalog through its facade with the request's
 * `CallContext`, so the answer is of the request's Market.
 */
export interface BrandTargets {
  /** The active ones among `ids` with a live product; null when catalog cannot answer. */
  liveBrands(context: CallContext, ids: readonly string[]): Promise<ReadonlySet<string> | null>;
}

export const BRAND_TARGETS = Symbol('STOREFRONT_BRAND_TARGETS');
