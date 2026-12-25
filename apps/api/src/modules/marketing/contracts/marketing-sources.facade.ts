import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

export type SellerSourceFailure = { readonly code: string };

/**
 * The one source of a shop (marketing plan PR 3.2; ADR-0065), for the seller referral of PR 3.5.
 * The source of a buyer account is asked through `customers`' account source registry instead,
 * because `marketing` imports the modules that claim it. `sellers` and `commission-payouts` cannot use this
 * facade for the same reason (ADR-0065 decision 3). Never inside a unit.
 */
export interface MarketingSourcesFacade {
  /**
   * The caller's own shop was brought by another shop. Rule `own-resources`, a seller session that
   * is not Login as Seller. `held`: it is stored, now or already; `taken`: another came first.
   * The caller checks first that the referral is valid and that the shop has not sold yet.
   */
  claimOwnSellerSource(
    context: CallContext,
    referringSellerId: Id<'Seller'>,
  ): Promise<Result<'held' | 'taken', SellerSourceFailure>>;
  /** The shop that brought a shop, or null. Rule `system`. */
  sellerSourceOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<Id<'Seller'> | null, SellerSourceFailure>>;
}

/** Nest token of the {@link MarketingSourcesFacade}, exported by `MarketingModule`. */
export const MARKETING_SOURCES_FACADE = Symbol('MARKETING_SOURCES_FACADE');
