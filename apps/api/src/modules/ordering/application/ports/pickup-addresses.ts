import type { CallContext, Id } from '@mondapac/shared-kernel';

/**
 * Where a buyer collects a paid pickup order, from sellers (its approved business file), read when
 * the buyer looks and never kept here. PERSONAL DATA (a seller may work from home): answered to
 * that buyer only; never logged, stored, cached, mailed or put in an event.
 */
export interface PickupAddresses {
  /**
   * The display lines of the address (the street lines, then one line with the locality, region
   * and postcode), or null when it cannot be read now. Never throws. Ask only for a seller order
   * already found among the caller's own collectable pickups: sellers cannot check it.
   */
  linesOf(
    context: CallContext,
    request: { readonly sellerId: Id<'Seller'>; readonly sellerOrderId: Id<'SellerOrder'> },
  ): Promise<readonly string[] | null>;
}

export const PICKUP_ADDRESSES = Symbol('ORDERING_PICKUP_ADDRESSES');
