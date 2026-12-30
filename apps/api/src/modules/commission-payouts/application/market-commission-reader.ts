import type { MarketContext } from '@mondapac/shared-kernel';
import type { CategoryDifferences } from '../domain/category-difference';
import type { DatedValue, MarketCommission } from '../domain/market-commission';
import type { CommissionPolicy } from './ports/commission-policy';
import type { MarketCommissionRepository } from './ports/market-commission.repository';

/** The first value of a setting that was never changed: the Market file's. */
const orFirst = <T>(stored: readonly DatedValue<T>[], first: T): readonly DatedValue<T>[] => {
  if (stored.length === 0) return [{ startsAt: null, value: first }];
  if (stored.some(({ startsAt }) => startsAt === null)) return stored;
  throw new Error('commission-payouts.market-commission-invalid');
};

/**
 * The one way to read the Market's general commission rate, its rule for exclusive customers and the
 * lead days of a seller's dispute deadline (ADR-0077): the dated versions, or the Market file's values
 * for a setting that has no version yet. Once a setting has a version the file is never read for it
 * again. Called inside an open unit; a failed read throws, so the caller's unit fails and nothing is
 * guessed.
 */
export class MarketCommissionReader {
  constructor(
    private readonly policy: CommissionPolicy,
    private readonly stored: Pick<
      MarketCommissionRepository,
      'versions' | 'disputeLeadDays' | 'categoryDifferences'
    >,
  ) {}

  /** Null when the Market has no commission settings: rates are unavailable (fail closed). */
  async read(market: MarketContext): Promise<MarketCommission | null> {
    const first = this.policy.firstValues(market);
    if (first === null) return null;
    const { generalRate, exclusiveRule } = await this.stored.versions(market);
    return {
      generalRate: orFirst(generalRate, first.generalRateBps),
      exclusiveRule: orFirst(exclusiveRule, first.exclusiveRule),
    };
  }

  /** The categories' own differences on the general rate; empty: every category has the general rate. */
  differences(market: MarketContext): Promise<CategoryDifferences> {
    return this.stored.categoryDifferences(market);
  }

  /** The lead days alone. Null when the Market has no commission settings: sellers get no deadline. */
  async disputeLeadDays(market: MarketContext): Promise<readonly DatedValue<number>[] | null> {
    const first = this.policy.firstValues(market);
    if (first === null) return null;
    return orFirst(await this.stored.disputeLeadDays(market), first.disputeLeadDays);
  }
}

export const MARKET_COMMISSION_READER = Symbol('MARKET_COMMISSION_READER');
