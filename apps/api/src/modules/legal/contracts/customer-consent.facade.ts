import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { BuyerTermsAct } from './buyer-terms.facade';

/** One channel's current marketing consent; `source` and `changedAt` null when never set. */
export interface AdminConsentState {
  readonly channel: string;
  /** Express opt-in: false until the customer agreed. */
  readonly granted: boolean;
  readonly source: string | null;
  /** The kinds of mail agreed to; empty without consent. */
  readonly kinds: readonly string[];
  /** ISO instant. */
  readonly changedAt: string | null;
}

/** The highest version of the Terms of use the customer accepted, and how. */
export interface AdminBuyerTerms {
  readonly versionNo: number;
  readonly act: BuyerTermsAct;
  /** ISO instant. */
  readonly acceptedAt: string;
}

/** What one customer agreed to. */
export interface AdminCustomerConsent {
  readonly channels: readonly AdminConsentState[];
  /** Null: nothing is recorded (older than the record, or no Terms were published). */
  readonly terms: AdminBuyerTerms | null;
}

/** One change of a marketing consent, as kept for the proof of consent. */
export interface AdminConsentChange {
  readonly channel: string;
  readonly granted: boolean;
  readonly source: string;
  /** The kinds of mail agreed to after the change; empty after a withdrawal. */
  readonly kinds: readonly string[];
  /** The version of the words agreed to; null after a withdrawal and on changes older than it. */
  readonly wording: string | null;
  /** ISO instant. */
  readonly occurredAt: string;
}

export interface AdminConsentHistoryRequest {
  readonly accountId: Id<'Account'>;
  /** Only the changes of these channels; null for all. */
  readonly channels: readonly string[] | null;
  readonly direction: 'asc' | 'desc';
  readonly window: { readonly offset: number; readonly limit: number };
  readonly withTotal: boolean;
}

export type CustomerConsentFailure = AccessDenied | { readonly code: 'access.unavailable' };

/**
 * The admin's reads of one customer's marketing consent and accepted Terms of use (customers management phase 2b), behind
 * `legal.customer-consent.view`, for a platform admin not acting as anyone. Read only; the
 * caller's `CallContext` is passed unchanged.
 */
export interface CustomerConsentFacade {
  adminCustomerConsent(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<AdminCustomerConsent, CustomerConsentFailure>>;

  adminCustomerConsentHistory(
    context: CallContext,
    request: AdminConsentHistoryRequest,
  ): Promise<
    Result<
      { readonly rows: readonly AdminConsentChange[]; readonly total: number | null },
      CustomerConsentFailure
    >
  >;
}

export const CUSTOMER_CONSENT_FACADE = Symbol('CUSTOMER_CONSENT_FACADE');
