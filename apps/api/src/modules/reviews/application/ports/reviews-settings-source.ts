import type { CallContext, Id } from '@mondapac/shared-kernel';

/**
 * The Market's live buyer reviews settings (reviews v2 phase 0), kept by `settings` and read
 * through its facade: `code -> value` of each setting an admin has changed (a code that is absent
 * uses its Market config value or its default). Null when they cannot be read: reviews then fails
 * closed as unavailable, never "off" by guess. Reads open their own unit: call it before a
 * read-write unit of the use case opens, never inside one.
 */
export interface ReviewsSettingsSource {
  read(context: CallContext): Promise<Readonly<Record<string, string>> | null>;
}

export const REVIEWS_SETTINGS_SOURCE = Symbol('REVIEWS_SETTINGS_SOURCE');

/**
 * Whether an account is one of the platform's team accounts, for the `internal` status (owner
 * decision of 5 Dec 2026: the customer group "Team"). Until that group is wired (reviews v2 phase
 * 0, PR 1b) the answer is always false, so `internal` is closed to everyone, like `off`.
 */
export interface TeamAccounts {
  isTeam(context: CallContext, accountId: Id<'Account'>): Promise<boolean>;
}

export const TEAM_ACCOUNTS = Symbol('REVIEWS_TEAM_ACCOUNTS');

/** No team account yet: `internal` is closed to everyone (fail closed). */
export const NO_TEAM_ACCOUNTS: TeamAccounts = { isTeam: () => Promise.resolve(false) };
