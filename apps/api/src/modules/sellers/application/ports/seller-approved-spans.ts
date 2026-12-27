import type { CallContext, Id, Temporal, TimeSpan } from '@mondapac/shared-kernel';

/**
 * Since `from`, when `identity` had each of up to 100 sellers approved. Called outside any unit of
 * work, with the caller's `CallContext` unchanged. A seller `identity` does not know in the Market is
 * absent. Throws when `identity` refuses or cannot answer.
 */
export interface SellerApprovedSpansSource {
  approvedSpansOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
    from: Temporal.Instant,
  ): Promise<ReadonlyMap<Id<'Seller'>, readonly TimeSpan[]>>;
}

export const SELLER_APPROVED_SPANS_SOURCE = Symbol('SELLER_APPROVED_SPANS_SOURCE');
