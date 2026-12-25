import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import { NOTHING_KNOWN, type ReferralSignals } from '../application/ports/referral-signals';
import type { ReferralMatches } from '../domain/credit';

const logger = new Logger('ReferralSignals');

/** Codes and references only: nothing of the two accounts, their contacts or their cards. */
export function logFailedComparison(module: string, code: string, context: CallContext): void {
  logger.warn({
    msg: 'promotions.referral-comparison-failed',
    module,
    code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * The {@link ReferralSignals} promotions holds: `ordering` imports `promotions`, so promotions
 * cannot import the two facades. `PromotionsOrderEventsModule` binds the reader at start-up; until
 * then, and for any failure, nothing is known.
 */
export class BoundReferralSignals implements ReferralSignals {
  #reader: ReferralSignals | null = null;

  bind(reader: ReferralSignals): void {
    this.#reader = reader;
  }

  async compare(...args: Parameters<ReferralSignals['compare']>): Promise<ReferralMatches> {
    const [context] = args;
    if (this.#reader === null) {
      logFailedComparison('promotions', 'not-bound', context);
      return NOTHING_KNOWN;
    }
    return this.#reader.compare(...args).catch(() => {
      logFailedComparison('promotions', 'threw', context);
      return NOTHING_KNOWN;
    });
  }
}
