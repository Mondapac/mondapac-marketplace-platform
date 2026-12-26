import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import { MAIL_TESTS_PER_HOUR, type MailTestLimit } from '../application/ports/mail-test-limit';

/**
 * {@link MailTestLimit} on the platform's shared counters. It uses the class of the emails an admin sends
 * themselves from a campaign (one hour, in PostgreSQL) under a subject of its own, so the two are counted
 * apart and no new class, with its migration, is needed.
 */
export class SubjectMailTestLimit implements MailTestLimit {
  constructor(private readonly counters: Pick<SubjectRateLimits, 'count'>) {}

  async take(market: MarketContext, accountId: Id<'Account'>): Promise<number | null> {
    const { count, retryAfterSeconds } = await this.counters.count(
      'campaign-email-sample',
      `mail-text-test:${market.marketId}:${accountId}`,
    );
    return count <= MAIL_TESTS_PER_HOUR ? null : retryAfterSeconds;
  }
}
