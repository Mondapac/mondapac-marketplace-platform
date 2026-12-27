import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** What a customer did beside the sentence "you agree to the Terms of use". */
export const BUYER_TERMS_ACTS = ['sign-up', 'order'] as const;
export type BuyerTermsAct = (typeof BUYER_TERMS_ACTS)[number];

export interface BuyerTermsAgreement {
  readonly accountId: Id<'Account'>;
  readonly act: BuyerTermsAct;
  /** The order, exactly when `act` is `order`. */
  readonly orderId: Id<'Order'> | null;
  /** When the customer did it: the version people read then is the accepted one. */
  readonly at: Temporal.Instant;
}

/** A version of the Terms of use that replaced another one. */
export interface BuyerTermsChange {
  readonly versionNo: number;
  readonly publishedAt: Temporal.Instant;
}

export type BuyerTermsFailure =
  | AccessDenied
  /** The published page could not be read now: worth a retry, never "there is none". */
  | { readonly code: 'terms.unavailable' };

/** The Terms of use of the buyers (lawyer's answer 24). Rule `system`; not exposed over HTTP. */
export interface BuyerTermsFacade {
  /**
   * Records which version the customer accepted, once per customer and version: the first act
   * stands. False when it was recorded before, or when no Terms of use were published at `at`. Safe
   * to repeat.
   */
  recordBuyerTerms(
    context: CallContext,
    agreement: BuyerTermsAgreement,
  ): Promise<Result<{ readonly recorded: boolean }, BuyerTermsFailure>>;

  /** The published Terms of use when they replaced a version; null for none and for the first one. */
  buyerTermsChange(
    context: CallContext,
  ): Promise<Result<BuyerTermsChange | null, BuyerTermsFailure>>;
}

export const BUYER_TERMS_FACADE = Symbol('BUYER_TERMS_FACADE');
