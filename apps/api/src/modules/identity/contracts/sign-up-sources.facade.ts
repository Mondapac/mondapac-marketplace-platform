import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { EmailCodeSource } from '../domain/email-sign-in-code';
import type { SignUpArm } from '../domain/sign-up-source';

// Restricted contract (pnpm boundaries): only reporting's adapter of the daily roll-up of guest
// sign-ups imports it, because it answers account ids. It is not exported by the contracts index.

/** The most accounts one page answers. */
export const MAX_SIGN_UP_SOURCES_PAGE = 1_000;
/** The most days one read answers, oldest first. */
export const MAX_SIGN_UP_SOURCE_DAYS = 60;
/** Whole UTC days, the created day included, an account has to order before its day is counted. */
export { SIGN_UP_SOURCE_COUNTED_AFTER_DAYS } from '../domain/sign-up-source';

/** A confirmed account created on the asked day and what its sign-up said. */
export interface CountedSignUp {
  readonly accountId: Id<'Account'>;
  readonly source: EmailCodeSource;
  /** The group of the comparison test; null for a browser in none. */
  readonly arm: SignUpArm | null;
}

export type SignUpSourcesFailure = AccessDenied | { readonly code: 'validation.failed' };

/**
 * What the daily roll-up of guest sign-ups reads and deletes of identity (guest sign-up PR 1.2).
 * Rule `system`. Only days whose accounts have all had their 30 days are answered or deleted; any
 * other day is `validation.failed`.
 */
export interface SignUpSourcesFacade {
  /** The UTC days that can be counted now and still have rows, oldest first. */
  daysToCount(
    context: CallContext,
  ): Promise<Result<readonly Temporal.PlainDate[], SignUpSourcesFailure>>;
  /** One page of a day's confirmed accounts, by account id after `after`. */
  signUpsOf(
    context: CallContext,
    request: { readonly day: Temporal.PlainDate; readonly after: Id<'Account'> | null },
  ): Promise<
    Result<
      { readonly items: readonly CountedSignUp[]; readonly next: Id<'Account'> | null },
      SignUpSourcesFailure
    >
  >;
  /** Deletes a counted day's rows, once its totals are kept. Safe to repeat. */
  forgetDay(
    context: CallContext,
    request: { readonly day: Temporal.PlainDate },
  ): Promise<Result<{ readonly deleted: number }, SignUpSourcesFailure>>;
}

/** Nest token of the {@link SignUpSourcesFacade}. */
export const IDENTITY_SIGN_UP_SOURCES = Symbol('IDENTITY_SIGN_UP_SOURCES');
