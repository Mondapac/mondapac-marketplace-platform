import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

/**
 * What the cart does for a buyer's account erasure (customers account deletion). Runs one use case
 * with the caller's `CallContext` unchanged; rule `system`. Not exposed over HTTP.
 */
export interface CartPrivacyFacade {
  /** Deletes the buyer's carts and the items saved for later. Safe to run twice. */
  forgetBuyer(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<
    Result<{ readonly carts: number; readonly savedItems: number }, { readonly code: string }>
  >;
}

/** Nest token of the {@link CartPrivacyFacade}, provided and exported by `CartModule`. */
export const CART_PRIVACY_FACADE = Symbol('CART_PRIVACY_FACADE');
