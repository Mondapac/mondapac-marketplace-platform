import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../../platform/authz';
import type { SignUpTestGroup } from '../../domain/guest-sign-ups';

/**
 * What the result card of the guest sign-up form asks of its owners at request time (guest sign-up
 * PR 3.1b), under the caller's own context: engagement checks its key again.
 */
export interface SignUpTestSource {
  /** How many days after a sign-up it is counted, with the first order it had until then. */
  readonly countedAfterDays: number;
  /** The browsers that joined each group from `from` to `to` (UTC days, both included). */
  guestsByGroup(
    context: CallContext,
    days: { readonly from: Temporal.PlainDate; readonly to: Temporal.PlainDate },
  ): Promise<Result<Readonly<Record<SignUpTestGroup, number>>, AccessDenied>>;
}

export const SIGN_UP_TEST_SOURCE = Symbol('reporting.SignUpTestSource');
