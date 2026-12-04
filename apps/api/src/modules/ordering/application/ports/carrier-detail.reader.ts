import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { AdminCarrierDetailView } from '../../../shipping';

/** The answer of {@link CarrierDetailReader.detailOf}. */
export interface CarrierDetailAnswer {
  /** False when the caller may not see carrier detail (no key): `detail` is then null. */
  readonly available: boolean;
  /** Null when the seller order has no carrier booking (or the caller may not see it). */
  readonly detail: AdminCarrierDetailView | null;
}

/**
 * The courier and fleet cost of one seller order, read through shipping's facade with the
 * caller's `CallContext` unchanged (the delivery section of the admin order page). Advisory: the
 * caller never fails the order page on it. An admin without shipping's key answers
 * `available: false`; any other refusal or failure throws.
 */
export interface CarrierDetailReader {
  detailOf(context: CallContext, sellerOrderId: Id<'SellerOrder'>): Promise<CarrierDetailAnswer>;
}

export const CARRIER_DETAIL_READER = Symbol('CARRIER_DETAIL_READER');
