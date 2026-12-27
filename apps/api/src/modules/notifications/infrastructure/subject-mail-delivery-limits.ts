import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import {
  EMAIL_SENDING_TESTS_PER_ADMIN,
  EMAIL_SENDING_TESTS_PER_MARKET,
  MAIL_BLOCK_LOOKUPS_PER_HOUR,
  MAIL_BLOCK_RELEASES_PER_HOUR,
  type MailDeliveryLimits,
} from '../application/ports/mail-delivery-limits';
import type { MailDeliveryProblem } from '../domain/in-app-notice';

/**
 * {@link MailDeliveryLimits} on the platform's shared counters: the one-hour class of the emails an
 * admin sends themselves, each under a subject of its own (as {@link SubjectMailTestLimit}).
 */
export class SubjectMailDeliveryLimits implements MailDeliveryLimits {
  constructor(private readonly counters: Pick<SubjectRateLimits, 'count'>) {}

  async test({ marketId }: MarketContext, by: Id<'Account'>) {
    const own = await this.#take(
      `email-sending-test:${marketId}:${by}`,
      EMAIL_SENDING_TESTS_PER_ADMIN,
    );
    return own ?? this.#take(`email-sending-test:${marketId}`, EMAIL_SENDING_TESTS_PER_MARKET);
  }

  lookUp({ marketId }: MarketContext, by: Id<'Account'>) {
    return this.#take(`mail-block-lookup:${marketId}:${by}`, MAIL_BLOCK_LOOKUPS_PER_HOUR);
  }

  release({ marketId }: MarketContext, by: Id<'Account'>) {
    return this.#take(`mail-block-release:${marketId}:${by}`, MAIL_BLOCK_RELEASES_PER_HOUR);
  }

  async isFirstOfHour({ marketId }: MarketContext, problem: MailDeliveryProblem) {
    return (await this.#take(`mail-delivery-problem:${marketId}:${problem}`, 1)) === null;
  }

  async #take(subject: string, most: number): Promise<number | null> {
    const counted = await this.counters.count('campaign-email-sample', subject);
    return counted.count <= most ? null : counted.retryAfterSeconds;
  }
}
