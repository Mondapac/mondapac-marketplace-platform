import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { SellerRegistration } from '../../contracts/tax.facade';

/**
 * Who is registered for the Market's indirect tax, read by `tax` itself through `sellers`
 * (ADR-0073 decision 2.1), outside any unit of `tax`.
 */
export interface SellerRegistrations {
  /**
   * One entry for every distinct id asked, at one instant. Null when any of it cannot be read: the
   * caller refuses the whole calculation and never takes a failure for "no period". Never throws.
   */
  at(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
    instant: Temporal.Instant,
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerRegistration> | null>;
}

export const SELLER_REGISTRATIONS = Symbol('TAX_SELLER_REGISTRATIONS');
