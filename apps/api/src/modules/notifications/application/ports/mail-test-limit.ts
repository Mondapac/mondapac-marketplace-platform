import type { Id, MarketContext } from '@mondapac/shared-kernel';

/** How many test emails one admin may send themselves in an hour (owner's design, 25 December 2026). */
export const MAIL_TESTS_PER_HOUR = 20;

export interface MailTestLimit {
  /**
   * Counts one more test email of the admin: null when it may go, else the seconds until the hour is over.
   * Throws when the count cannot be read, so nothing is sent.
   */
  take(market: MarketContext, accountId: Id<'Account'>): Promise<number | null>;
}

export const MAIL_TEST_LIMIT = Symbol('MAIL_TEST_LIMIT');
