import type { CallContext, Id } from '@mondapac/shared-kernel';

/** The published names of products, for an admin who reviews what a promotion covers. */
export interface ProductNames {
  /** A product without a published name now is absent; `unavailable` when they cannot be read. */
  productNames(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<ReadonlyMap<Id<'Product'>, string> | 'unavailable'>;
}

export const PRODUCT_NAMES = Symbol('PROMOTIONS_PRODUCT_NAMES');
