import type { CallContext, Id } from '@mondapac/shared-kernel';

export const SELLER_STANDING = Symbol('PAYMENTS_SELLER_STANDING');

/** What "Remind" asks of sellers before it asks for a mail. */
export interface SellerStanding {
  /** `inactive`: known, but not approved now (suspended, for example). */
  standingOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<'active' | 'inactive' | 'unknown' | 'unavailable'>;
}
