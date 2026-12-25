import type { CallContext, Id } from '@mondapac/shared-kernel';

/** What a store offers for an order that is not wanted now. */
export interface LaterOrderMethods {
  readonly pickup: boolean;
  /** How many local days after today a delivery window may be picked for; null: no such delivery. */
  readonly scheduledDaysAhead: number | null;
}

/**
 * Which stores a buyer can order from for a later time (Pickup or a Scheduled delivery). Bound to
 * shipping by `SellerStoreStatusModule`, because shipping imports sellers. Null when it cannot be
 * read, never an empty map; a store it does not know is absent. The caller holds no unit open.
 */
export interface LaterOrderMethodsReader {
  of(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, LaterOrderMethods> | null>;
}

export const LATER_ORDER_METHODS = Symbol('LATER_ORDER_METHODS');
