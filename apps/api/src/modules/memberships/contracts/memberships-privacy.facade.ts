import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

/**
 * What memberships does for a buyer's account erasure (customers account deletion). Runs one use
 * case with the caller's `CallContext` unchanged; rule `system`. Not exposed over HTTP.
 */
export interface MembershipsPrivacyFacade {
  /** Deletes the buyer's counted orders in the Market; answers how many. Safe to run twice. */
  forgetBuyer(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly orders: number }, { readonly code: string }>>;
}

/** Nest token of the {@link MembershipsPrivacyFacade}, provided and exported by `MembershipsModule`. */
export const MEMBERSHIPS_PRIVACY_FACADE = Symbol('MEMBERSHIPS_PRIVACY_FACADE');
