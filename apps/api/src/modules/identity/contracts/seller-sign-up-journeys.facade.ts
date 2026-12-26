import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** The most sign-ups one page answers. */
export const MAX_SELLER_SIGN_UPS_PAGE = 1_000;
/** Whole days identity keeps a sign-up; reporting copies it long before. */
export const SELLER_SIGN_UP_KEPT_DAYS = 35;

/** A seller sign-up with an emailed code: ids and times only. */
export interface SellerSignUpProgress {
  readonly signUpId: Id<'SellerSignUpJourney'>;
  readonly startedAt: Temporal.Instant;
  readonly emailProvenAt: Temporal.Instant | null;
  /** The seller it ended in; null until the password is set. */
  readonly sellerId: Id<'Seller'> | null;
  /** The address turned out to have an account, so it was no sign-up and is not counted. */
  readonly hadAccount: boolean;
}

/**
 * What reporting reads of identity for the seller sign-up funnel (seller sign-up 4.2). Rule
 * `system`. Never an address or a name.
 */
export interface SellerSignUpJourneysFacade {
  /** One page of the sign-ups started at `since` or later, oldest first; `next` is null at the end. */
  signUpsStartedSince(
    context: CallContext,
    request: { readonly since: Temporal.Instant; readonly after: SellerSignUpPageStart | null },
  ): Promise<Result<SellerSignUpPage, AccessDenied>>;
}

export interface SellerSignUpPageStart {
  readonly startedAt: Temporal.Instant;
  readonly signUpId: Id<'SellerSignUpJourney'>;
}

export interface SellerSignUpPage {
  readonly items: readonly SellerSignUpProgress[];
  readonly next: SellerSignUpPageStart | null;
}

/** Nest token of the {@link SellerSignUpJourneysFacade}. */
export const IDENTITY_SELLER_SIGN_UP_JOURNEYS = Symbol('IDENTITY_SELLER_SIGN_UP_JOURNEYS');
