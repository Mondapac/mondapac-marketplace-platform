import type { CallContext, Result } from '@mondapac/shared-kernel';

// Whether Mondapac itself is registered for the Market's indirect tax (ADR-0073 decision 6). A
// contract of its own and not a method of `TaxFacade`, so that dependency-cruiser can confine it:
// `own-tax-status-contract-is-for-its-readers` lets only the listed readers import it, and
// `contracts/index.ts` does not export it. Checkout reads the status in `TaxAnswer` instead.

/** `unknown`: no period is recorded for now. It is never "not registered". */
export type OwnTaxStatus = 'unknown' | 'registered' | 'not-registered';

/** A recorded status; it holds until the next one starts. */
export interface OwnRegistrationSince {
  readonly registered: boolean;
  /** Its first day (`YYYY-MM-DD`) in the Market's zone. */
  readonly startsOn: string;
}

export interface OwnTaxStatusFacade {
  /**
   * The status now, for the system only. Opens a unit of its own: ask it before a unit, never inside
   * one. `tax.unavailable` is a fault: do nothing that needs the status, and try again.
   */
  ownTaxStatus(
    context: CallContext,
  ): Promise<Result<OwnTaxStatus, { readonly code: 'tax.unavailable' }>>;
  /**
   * Every recorded status, the oldest first, for an admin's own request: the report of Mondapac's own
   * tax counts the days on which it was registered. The days before the first are unknown. Without the
   * reason, the admin or the letter. Opens a unit of its own, as above.
   */
  ownRegistrations(
    context: CallContext,
  ): Promise<Result<readonly OwnRegistrationSince[], { readonly code: 'tax.unavailable' }>>;
}

/** Nest token of the {@link OwnTaxStatusFacade}, provided and exported by `TaxModule`. */
export const OWN_TAX_STATUS_FACADE = Symbol('OWN_TAX_STATUS_FACADE');
