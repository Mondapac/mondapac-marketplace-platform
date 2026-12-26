import type { CallContext, Id } from '@mondapac/shared-kernel';

/** The display names of admins, for "changed by". Personal data: never logged. */
export interface AdminNames {
  /** An admin who cannot be named is absent. Never throws: the page then shows no name. */
  namesOf(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<string, string>>;
}

export const TAX_ADMIN_NAMES = Symbol('TAX_ADMIN_NAMES');
