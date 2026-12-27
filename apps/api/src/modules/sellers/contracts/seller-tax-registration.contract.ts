import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { SellersUnavailable, SellersValidationFailed } from './sellers.facade';

// The seller-tax-registration contract of `sellers` (ADR-0073 decision 2.1). A contract of its own
// and not a method of `SellersFacade`, so that dependency-cruiser can confine it:
// `seller-tax-registration-contract-is-for-tax` lets only `modules/sellers/`, `tax`'s adapter and
// provider file, and `reporting`'s adapter of the seller's own registration warning (PR 4.2) import
// it. `contracts/index.ts` does not export it. Everybody else asks `tax` for a tax and never learns or
// judges who is registered.

/**
 * What `tax` may know of a seller's indirect-tax registration at one instant. Never the number, a
 * name or a date. The period id is opaque: a caller stores and echoes it. No period is UNKNOWN,
 * never "not registered" (ADR-0073 decision 2.2).
 */
export type SellerTaxRegistration =
  | { readonly registered: boolean; readonly periodId: Id<'TaxRegistrationPeriod'> }
  | { readonly registered: null; readonly periodId: null };

/** One entry per distinct requested id. */
export type SellerTaxRegistrationMap = ReadonlyMap<Id<'Seller'>, SellerTaxRegistration>;

/** The most sellers one call may name (as every batch read of `sellers`). */
export const MAX_TAX_REGISTRATION_IDS = 100;

export interface SellerTaxRegistrationReader {
  /**
   * The registration of up to 100 sellers of the Market in force at `at`, for any request actor (a
   * guest's cart asks too); the answer does not depend on who asks. A seller without a period then,
   * an id of another Market and one never issued all answer "no period". A failed read is
   * `sellers.unavailable` for the whole call, never "no period". Not exposed over HTTP.
   */
  taxRegistrationOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
    at: Temporal.Instant,
  ): Promise<
    Result<SellerTaxRegistrationMap, AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;
}

/** Nest token of the {@link SellerTaxRegistrationReader}, provided and exported by `SellersModule`. */
export const SELLER_TAX_REGISTRATION = Symbol('SELLER_TAX_REGISTRATION');
