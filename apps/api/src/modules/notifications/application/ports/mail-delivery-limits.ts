import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { MailDeliveryProblem } from '../../domain/in-app-notice';

/** Tests of email sending in an hour: by one admin, and by all admins of a Market together. */
export const EMAIL_SENDING_TESTS_PER_ADMIN = 5;
export const EMAIL_SENDING_TESTS_PER_MARKET = 10;
/** Blocked addresses one admin may look up, and release, in an hour. */
export const MAIL_BLOCK_LOOKUPS_PER_HOUR = 30;
export const MAIL_BLOCK_RELEASES_PER_HOUR = 10;

/**
 * Each of the first three counts one more try of the admin: null when it may go on, else the seconds
 * until the hour is over. They throw when the count cannot be read, so nothing is done.
 */
export interface MailDeliveryLimits {
  test(market: MarketContext, by: Id<'Account'>): Promise<number | null>;
  lookUp(market: MarketContext, by: Id<'Account'>): Promise<number | null>;
  release(market: MarketContext, by: Id<'Account'>): Promise<number | null>;
  /** Whether the admins were not told of this problem in the running hour. */
  isFirstOfHour(market: MarketContext, problem: MailDeliveryProblem): Promise<boolean>;
}

export const MAIL_DELIVERY_LIMITS = Symbol('MAIL_DELIVERY_LIMITS');
