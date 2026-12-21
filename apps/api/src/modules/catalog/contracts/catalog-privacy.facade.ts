import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

/**
 * What catalog does for a buyer's account erasure (customers account deletion). Each method runs
 * one use case with the caller's `CallContext` unchanged; rule `system`. Not exposed over HTTP.
 */
export interface CatalogPrivacyFacade {
  /**
   * Removes the account id from the account's buyer reports of a mistake in food facts in the
   * Market (the reason codes stay, with no buyer); answers how many reports changed. Safe to run
   * twice.
   */
  forgetDietReporter(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly reports: number }, { readonly code: string }>>;
}

/** Nest token of the {@link CatalogPrivacyFacade}, provided and exported by `CatalogModule`. */
export const CATALOG_PRIVACY_FACADE = Symbol('CATALOG_PRIVACY_FACADE');
