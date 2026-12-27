import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import {
  FOLLOW_UP_LIMITS,
  type FollowUpAction,
  type FollowUpLimits,
} from '../application/ports/follow-up-limits';

/**
 * {@link FollowUpLimits} on the platform's shared counters. It uses the one-hour class of the test
 * emails (in PostgreSQL) under subjects of its own, as notifications' mail-text test does, so no new
 * class with its migration is needed.
 */
export class SubjectFollowUpLimits implements FollowUpLimits {
  constructor(private readonly counters: Pick<SubjectRateLimits, 'count'>) {}

  async take(
    market: MarketContext,
    action: FollowUpAction,
    adminId: Id<'Account'>,
    sellerId: Id<'Seller'>,
  ): Promise<number | null> {
    const limits = FOLLOW_UP_LIMITS[action];
    const subject = `payout-account-${action}:${market.marketId}`;
    // The admin first: attempts past an admin's own limit do not use up the seller's.
    const admin = await this.counters.count('campaign-email-sample', `${subject}:admin:${adminId}`);
    if (admin.count > limits.perAdmin) return admin.retryAfterSeconds;
    const seller = await this.counters.count(
      'campaign-email-sample',
      `${subject}:seller:${sellerId}`,
    );
    return seller.count > limits.perSeller ? seller.retryAfterSeconds : null;
  }
}
