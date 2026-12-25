import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import {
  MAX_SAMPLES_PER_HOUR,
  type EmailSampleLimit,
} from '../application/ports/email-sample-limit';

/** {@link EmailSampleLimit} on the platform's shared counters (a one-hour window). */
export class SubjectEmailSampleLimit implements EmailSampleLimit {
  constructor(private readonly counters: SubjectRateLimits) {}

  async take(market: MarketContext, accountId: Id<'Account'>): Promise<boolean> {
    const { count } = await this.counters.count(
      'campaign-email-sample',
      `${market.marketId}:${accountId}`,
    );
    return count <= MAX_SAMPLES_PER_HOUR;
  }
}
