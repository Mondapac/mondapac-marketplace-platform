import type { CallContext, Id } from '@mondapac/shared-kernel';

/** The display names of admins, for "Run again by". Personal data: never logged. */
export interface AdminNames {
  /** An admin who cannot be named is absent. Never throws: the page then shows the id. */
  namesOf(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<string, string>>;
}

export const ADMIN_NAMES = Symbol('PAYMENTS_ADMIN_NAMES');
