import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { GuestSignUpGroup } from '../../domain/guest-sign-ups';

/** An owner refused or failed: the day stays and is tried again next run. */
export interface GuestSignUpsUnavailable {
  readonly code: string;
}

/**
 * What the daily roll-up of guest sign-ups asks of identity (the accounts of a day) and ordering
 * (their first paid orders), as the system actor. Only totals come back to reporting's application
 * layer; the account ids stay inside the adapter's one call.
 */
export interface GuestSignUpSources {
  /** The UTC days that can be counted now and are not deleted yet, oldest first. */
  daysToCount(
    context: CallContext,
  ): Promise<Result<readonly Temporal.PlainDate[], GuestSignUpsUnavailable>>;
  /** The totals of one of those days; none when no account of it was confirmed. */
  totalsOf(
    context: CallContext,
    day: Temporal.PlainDate,
  ): Promise<Result<readonly GuestSignUpGroup[], GuestSignUpsUnavailable>>;
  /** Tells identity to delete the day's rows, once its totals are kept. */
  forget(
    context: CallContext,
    day: Temporal.PlainDate,
  ): Promise<Result<void, GuestSignUpsUnavailable>>;
}

export const GUEST_SIGN_UP_SOURCES = Symbol('reporting.GuestSignUpSources');
