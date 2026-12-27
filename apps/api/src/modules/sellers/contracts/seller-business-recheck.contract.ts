import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { BusinessRecheck } from '../domain/business-recheck';
import type { SellersValidationFailed } from './sellers.facade';

// Whether the business register confirms the number of an approved seller, for the payout run only
// (commission-payouts design 4.6 condition 6, request S-e). A contract of its own and not a method of
// `SellersFacade`: the dependency-cruiser rule `seller-business-recheck-contract-is-for-payouts` lets
// only the payout adapter of commission-payouts import it. `contracts/index.ts` does not export it.

export type { BusinessRecheck };

/** The most sellers one call may name (as every batch read of `sellers`). */
export const MAX_BUSINESS_RECHECK_IDS = 100;

export interface SellerBusinessRecheckReader {
  /**
   * Per distinct requested seller, where the number of its approved file stands with the register. It
   * reads the stored answer and asks nobody. An unknown id, another Market's id and a seller without an
   * approved number are `not-done`. Rule `system`. Never the number, a register value or a date. A read
   * that fails throws: the caller must not take it for an answer. Not exposed over HTTP.
   */
  businessRechecksOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<ReadonlyMap<Id<'Seller'>, BusinessRecheck>, AccessDenied | SellersValidationFailed>
  >;
}

export const SELLER_BUSINESS_RECHECK = Symbol('SELLERS_SELLER_BUSINESS_RECHECK');
