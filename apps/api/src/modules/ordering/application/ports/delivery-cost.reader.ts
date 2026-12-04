import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { DeliveryCostExtra } from '../../domain/admin-delivery-cost-list';

/** The answer of {@link DeliveryCostReader.costsOf}. */
export interface DeliveryCostAnswer {
  /** False when the caller may not see carrier delivery (no key): `costs` is then empty. */
  readonly available: boolean;
  /** Only seller orders that were asked for and have a fallback booking or a fleet fee. */
  readonly costs: ReadonlyMap<Id<'SellerOrder'>, DeliveryCostExtra>;
}

/**
 * What the platform paid fleets beyond the buyer's quote for a page of seller orders, read through
 * shipping's facade with the caller's `CallContext` unchanged (the admin Delivery costs list).
 * Called once per page, after the list's read unit has closed. Advisory: the caller never fails
 * the list on it. An admin without shipping's key answers `available: false`; any other refusal
 * or failure throws.
 */
export interface DeliveryCostReader {
  costsOf(
    context: CallContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<DeliveryCostAnswer>;
}

export const DELIVERY_COST_READER = Symbol('DELIVERY_COST_READER');
