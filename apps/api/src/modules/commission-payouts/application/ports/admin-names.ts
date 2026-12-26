import type { CallContext, Id } from '@mondapac/shared-kernel';

/** The display names of admins, for "Approved by" and "Decided by". Personal data: never logged. */
export interface AdminNames {
  /** An admin who cannot be named is absent. Never throws: the page then shows the id. */
  namesOf(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<string, string>>;
}

export const ADMIN_NAMES = Symbol('COMMISSION_PAYOUTS_ADMIN_NAMES');
