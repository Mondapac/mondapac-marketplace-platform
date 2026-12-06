import type { CallContext } from '@mondapac/shared-kernel';

/**
 * The Market's live buyer reviews settings (reviews v2 phase 0), kept by `settings` and read
 * through its facade: `code -> value` of each setting an admin has changed (a code that is absent
 * uses its Market config value or its default). Null when they cannot be read: reviews then fails
 * closed as unavailable, never "off" by guess. Reads open their own unit: call it before a
 * read-write unit of the use case opens, never inside one.
 */
export interface ReviewsSettingsSource {
  read(context: CallContext): Promise<Readonly<Record<string, string>> | null>;
  /**
   * Every live reviews blocked word of the Market, any language (PR 1b), for the profanity check
   * of a buyer's review; never shown. Null when unreadable: the write fails closed.
   */
  blockedWords(context: CallContext): Promise<readonly string[] | null>;
}

export const REVIEWS_SETTINGS_SOURCE = Symbol('REVIEWS_SETTINGS_SOURCE');

/**
 * Whether the signed-in buyer is one of the platform's team accounts, for the `internal` status
 * (owner decision of 5 Dec 2026: a member of the customer group the setting `reviews-team-group`
 * names, "Team"). Asked with the buyer's own context; any failure, an unknown or archived group
 * is false (fail closed).
 */
export interface TeamAccounts {
  isTeam(context: CallContext, groupId: string): Promise<boolean>;
}

export const TEAM_ACCOUNTS = Symbol('REVIEWS_TEAM_ACCOUNTS');

/** No team account: `internal` is closed to every buyer (fail closed; tests). */
export const NO_TEAM_ACCOUNTS: TeamAccounts = { isTeam: () => Promise.resolve(false) };
