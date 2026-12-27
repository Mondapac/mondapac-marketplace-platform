import type { CallContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { RetentionPeriods } from '../../../platform/retention/retention-periods';
import type {
  ApplicationRetention,
  ApplicationRetentionPolicy,
} from '../application/ports/abandoned-applications';

/**
 * {@link ApplicationRetentionPolicy} on the law and tax rule `seller-applications` (ADR-0076), only in a
 * Market whose configuration switches the purge on (`sellers.applicationRetention.purge`).
 */
export class RuleApplicationRetention implements ApplicationRetentionPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly periods: Pick<RetentionPeriods, 'toDeleteBy'>,
  ) {}

  async retentionOf(context: CallContext): Promise<ApplicationRetention | null> {
    const { sellers } = this.markets.get(context.market.marketId);
    if (sellers?.applicationRetention?.purge !== true) return null;
    const kept = await this.periods.toDeleteBy(context, 'seller-applications');
    return kept === null
      ? null
      : { unfinished: kept.unfinishedMonths, rejected: kept.rejectedMonths };
  }
}
