import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import {
  CONNECTION_TESTS_PER_ADMIN,
  CONNECTION_TESTS_PER_SERVICE,
} from '../application/connection-tests';
import type { ConnectionTestLimit } from '../application/ports/connection-test-limit';

/**
 * {@link ConnectionTestLimit} on the platform's shared counters. Like the tests of email texts it uses the
 * class of an admin's own email samples (one hour, in PostgreSQL) under subjects of its own, so it is
 * counted apart and needs no new class with its migration.
 */
export class SubjectConnectionTestLimit implements ConnectionTestLimit {
  constructor(private readonly counters: Pick<SubjectRateLimits, 'count'>) {}

  async take(
    { marketId }: MarketContext,
    by: Id<'Account'>,
    service: string,
    purpose: 'button' | 'save',
  ): Promise<number | null> {
    const limits = [
      [`${by}`, CONNECTION_TESTS_PER_ADMIN],
      ['all', CONNECTION_TESTS_PER_SERVICE],
    ] as const;
    for (const [who, limit] of limits) {
      const { count, retryAfterSeconds } = await this.counters.count(
        'campaign-email-sample',
        `connection-test:${purpose}:${marketId}:${service}:${who}`,
      );
      // An admin over their own limit does not use up the others'.
      if (count > limit) return retryAfterSeconds;
    }
    return null;
  }
}
