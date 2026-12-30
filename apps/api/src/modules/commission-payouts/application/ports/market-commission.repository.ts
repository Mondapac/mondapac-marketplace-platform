import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ExclusiveCommissionRule } from '../../domain/commission';
import type { CategoryDifferences } from '../../domain/category-difference';
import type { DatedValue } from '../../domain/market-commission';
import type { DatedPayoutNumbers } from '../../domain/payout-settings';
import type {
  CommissionedSales,
  MarketCommissionVersion,
} from '../../domain/market-commission-change';

/** What the database holds of a Market: an empty list means that setting was never changed. */
export interface StoredMarketCommission {
  readonly generalRate: readonly DatedValue<number>[];
  readonly exclusiveRule: readonly DatedValue<ExclusiveCommissionRule | null>[];
}

export interface MarketCommissionRepository {
  /**
   * Every uncancelled version of the two rate settings, inside the caller's open unit. Throws on a row
   * that holds no usable value: a damaged row is never read as "no version". No other setting is read:
   * a checkout never waits for one.
   */
  versions(market: MarketContext): Promise<StoredMarketCommission>;

  /** The same for the payout settings; an empty list means that setting was never changed. */
  payoutNumbers(market: MarketContext): Promise<DatedPayoutNumbers<number>>;

  /** The same for the lead days of a seller's dispute deadline. */
  disputeLeadDays(market: MarketContext): Promise<readonly DatedValue<number>[]>;

  /** Every uncancelled own difference of a category; empty while no category ever had one. */
  categoryDifferences(market: MarketContext): Promise<CategoryDifferences>;

  /** Every uncancelled version of every setting, with who decided it and why. Throws on a damaged row. */
  live(market: MarketContext): Promise<readonly MarketCommissionVersion[]>;

  /** The newest decisions first, cancelled ones included; without the copies of the Market file. */
  history(market: MarketContext, limit: number): Promise<readonly MarketCommissionVersion[]>;

  /** One version, cancelled or not. */
  find(
    market: MarketContext,
    id: Id<'MarketCommissionVersion'>,
  ): Promise<MarketCommissionVersion | null>;

  /**
   * Adds versions in the given order. The table refuses one that does not follow the version in force
   * (23001) and a second first or second waiting version of a setting (23505).
   */
  add(market: MarketContext, versions: readonly MarketCommissionVersion[]): Promise<void>;

  /** Cancels a version once; false when it was cancelled already. The table refuses a started one. */
  cancel(
    market: MarketContext,
    id: Id<'MarketCommissionVersion'>,
    cancelled: NonNullable<MarketCommissionVersion['cancelled']>,
  ): Promise<boolean>;

  /** Uncancelled versions with a start not after `now` whose start was not recorded yet, oldest first. */
  startedUnrecorded(
    market: MarketContext,
    now: Temporal.Instant,
  ): Promise<readonly MarketCommissionVersion[]>;

  /** Records that a version started; false when another run did. */
  recordStart(
    market: MarketContext,
    id: Id<'MarketCommissionVersion'>,
    at: Temporal.Instant,
  ): Promise<boolean>;
}

/** What the preview of a change reads of the Market's sales and sellers. */
export interface CommissionPreviewReader {
  /**
   * The commission lines recorded since an instant in one currency, before refunds, added up; `ownRate`
   * are the sellers with a rate of their own.
   */
  salesSince(
    market: MarketContext,
    query: {
      readonly currency: string;
      readonly since: Temporal.Instant;
      readonly ownRate: readonly Id<'Seller'>[];
    },
  ): Promise<readonly CommissionedSales[]>;
}

export const MARKET_COMMISSION_REPOSITORY = Symbol('MARKET_COMMISSION_REPOSITORY');
export const COMMISSION_PREVIEW_READER = Symbol('COMMISSION_PREVIEW_READER');
