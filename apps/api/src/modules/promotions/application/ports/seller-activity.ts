import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';

/**
 * Since when a seller has been active (selling) in the Market: the clock of the "active for fewer
 * than 30 days needs approval" rule. Null when it is not known (never approved, or the read
 * failed); the rule then treats the seller as new (fail closed). Bound to `sellers`'
 * `activeSinceOf` (the first approval of the seller's business file). Called before any unit
 * opens.
 */
export interface SellerActivity {
  activeSince(context: CallContext, sellerId: Id<'Seller'>): Promise<Temporal.Instant | null>;
  /**
   * The IANA zone the seller works in, for the hours of its promotions (`operatingZones` of
   * `sellers`; ADR-0005): `zone` is null when it has no approved file yet, the
   * answer itself when it could not be read.
   */
  operatingZone(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<{ readonly zone: string | null } | null>;
}

export const SELLER_ACTIVITY = Symbol('PROMOTIONS_SELLER_ACTIVITY');
