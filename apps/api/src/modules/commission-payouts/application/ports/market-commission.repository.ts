import type { MarketContext } from '@mondapac/shared-kernel';
import type { ExclusiveCommissionRule } from '../../domain/commission';
import type { DatedValue } from '../../domain/market-commission';

/** What the database holds of a Market: an empty list means that setting was never changed. */
export interface StoredMarketCommission {
  readonly generalRate: readonly DatedValue<number>[];
  readonly exclusiveRule: readonly DatedValue<ExclusiveCommissionRule | null>[];
}

export interface MarketCommissionRepository {
  /**
   * Every uncancelled version of the Market, inside the caller's open unit. Throws on a row that holds
   * no usable value: a damaged row is never read as "no version".
   */
  versions(market: MarketContext): Promise<StoredMarketCommission>;
}

export const MARKET_COMMISSION_REPOSITORY = Symbol('MARKET_COMMISSION_REPOSITORY');
