import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { FacadeValidationFailed } from './seller-access.contract';

// Whether the owner of a seller is protected by a second factor, for the payout run only (ADR-0018
// decision 5; commission-payouts design 4.6 condition 5, request ID-3). A contract of its own: the
// dependency-cruiser rule `seller-owner-second-factor-contract-is-for-payouts` lets only the payout
// adapter of commission-payouts import it, and `contracts/index.ts` does not export it, because
// "this shop's owner has no second factor" is a list of easy targets.

/** The most sellers one call may name. */
export const MAX_SECOND_FACTOR_SELLER_IDS = 100;

export interface SellerOwnerSecondFactorReader {
  /**
   * Per distinct requested seller, whether every owner has an active second factor on an active,
   * verified account. No owner, an unknown id and another Market's id are `false`. Rule `system`. Never
   * an account, a name or a date. A read that fails throws: the caller must not take it for an answer.
   * Not exposed over HTTP.
   */
  ownersSecured(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, boolean>, AccessDenied | FacadeValidationFailed>>;
}

export const SELLER_OWNER_SECOND_FACTOR = Symbol('IDENTITY_SELLER_OWNER_SECOND_FACTOR');
