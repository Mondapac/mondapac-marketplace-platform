import type { FieldIssue } from '../domain/promotion';

export type { FieldIssue };

/**
 * Every refusal a promotions use case answers (besides the gate's own). The code is the whole
 * message: no promotion name or code travels in a failure.
 */
export type PromotionsFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  /** Promotions are off in this Market (the default until an admin switches them on). */
  | { readonly code: 'promotions.disabled' }
  /** The Market has no promotions settings, or a read failed: callers fail closed. */
  | { readonly code: 'promotions.unavailable' }
  /** Unknown and someone else's promotion are one answer. */
  | { readonly code: 'promotions.not-found' }
  | { readonly code: 'promotions.code-taken' }
  /** The promotion's state does not allow this (pause of a paused one is idempotent, not this). */
  | { readonly code: 'promotions.invalid-state' }
  /** The coupon would spend the platform's money, and the Market's tax ruling is not confirmed. */
  | { readonly code: 'promotions.tax-ruling-pending' }
  /** Over the limit on trying codes; nothing about the code is said. */
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  /** An admin cannot give a coupon to their own customer account. */
  | { readonly code: 'promotions.own-account' }
  /** The apology was approved, declined or closed before. */
  | { readonly code: 'promotions.apology-decided' }
  /** The gift coupon was approved, declined or closed before. */
  | { readonly code: 'promotions.gift-coupon-decided' }
  /** The admin who asked for an apology or a gift above a limit cannot decide on it. */
  | { readonly code: 'promotions.approver-is-requester' }
  /** Only a Platform Administrator who has held the role for long enough approves one. */
  | { readonly code: 'promotions.approver-not-settled' }
  /** Who asked is not an admin, or not for long enough: it can be approved later, or declined. */
  | { readonly code: 'promotions.requester-not-settled' }
  /** The change gives one buyer more than a second admin approved, on a promotion that ran already. */
  | { readonly code: 'promotions.raise-needs-approval' }
  /** The seller already has the Market's maximum of active and pending promotions. */
  | { readonly code: 'promotions.too-many-active' }
  /** Not editable by this caller: an admin on a seller's promotion, a rejected promotion. */
  | { readonly code: 'promotions.not-editable' }
  /**
   * The customer cannot be referred: they are the referrer, have ordered before, were referred
   * already, or the facts to tell could not be read. One answer for all of them.
   */
  | { readonly code: 'promotions.referral-not-eligible' }
  /** Somebody published the buyer referral reward since the caller read it: read it again. */
  | { readonly code: 'promotions.referral-program-changed' }
  /** Somebody changed the free-delivery settings since the caller read them: read them again. */
  | { readonly code: 'promotions.free-delivery-changed' }
  /** The held referral was looked at again since the caller read it: what was found must be seen. */
  | { readonly code: 'promotions.referral-changed' }
  /** The held referral was released or refused before. */
  | { readonly code: 'promotions.referral-decided' }
  /** Only a refused referral that knows its order can be opened again, and only once. */
  | { readonly code: 'promotions.referral-not-reopenable' }
  /** The step-up refusals of identity, as the use case passes them on. */
  | {
      readonly code: 'second-factor.required';
      readonly actionKey: string;
      /** What the code has to be given for, where the server names it. */
      readonly subject?: string;
    }
  | { readonly code: 'second-factor.enrolment-required'; readonly actionKey: string }
  | { readonly code: 'access.unavailable' };

/** The refusals of the reads that need no input beyond the Market. */
export type ReadFailure = Extract<
  PromotionsFailure,
  { readonly code: 'access.denied' | 'promotions.disabled' | 'promotions.unavailable' }
>;
