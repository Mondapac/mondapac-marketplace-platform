import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';

/** The paid orders a seller got in some spans of time, from `ordering` (ADR-0073 decision 2.7). */
export interface SellerPlacedOrders {
  /** Null when `ordering` cannot say: a change is then not prepared without the number. */
  countIn(
    context: CallContext,
    sellerId: Id<'Seller'>,
    spans: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ): Promise<number | null>;
}

export const SELLER_PLACED_ORDERS = Symbol('SELLER_PLACED_ORDERS');
