import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { DatedValue } from '../../domain/market-commission';
import type { DatedPayoutNumbers } from '../../domain/payout-settings';
import type { SellerSetting, SellerSettingVersion } from '../../domain/seller-setting';

/**
 * The sellers' own values as dated versions (`commission_payouts.seller_setting_versions`, ADR-0077). Every
 * method runs inside the caller's open unit and is scoped by the Market.
 */
export interface SellerSettingRepository {
  /** The uncancelled payout terms of one seller; an empty list: never a value of its own. */
  numbersOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<DatedPayoutNumbers<number | null>>;

  /**
   * The uncancelled commission rates of up to 100 sellers, or of every seller of the Market with
   * `null`; a null value is "the general rate from then on". A seller that never had a rate of its own is
   * not in the answer.
   */
  ratesOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[] | null,
  ): Promise<ReadonlyMap<Id<'Seller'>, readonly DatedValue<number | null>[]>>;

  /** Every uncancelled version of these settings of one seller. */
  live(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    settings: readonly SellerSetting[],
  ): Promise<readonly SellerSettingVersion[]>;

  /** The newest decisions about these settings of one seller first, cancelled ones included. */
  history(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    settings: readonly SellerSetting[],
    limit: number,
  ): Promise<readonly SellerSettingVersion[]>;

  find(market: MarketContext, id: Id<'SellerSettingVersion'>): Promise<SellerSettingVersion | null>;

  /**
   * Adds versions in the given order. The table refuses one that does not follow the version in force
   * (23001) and a second first or second waiting version of a setting (23505).
   */
  add(market: MarketContext, versions: readonly SellerSettingVersion[]): Promise<void>;

  /** Cancels a version once; false when it was cancelled already. The table refuses a started one. */
  cancel(
    market: MarketContext,
    id: Id<'SellerSettingVersion'>,
    cancelled: NonNullable<SellerSettingVersion['cancelled']>,
  ): Promise<boolean>;

  /** Uncancelled versions with a start not after `now` whose start was not recorded yet, oldest first. */
  startedUnrecorded(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly SellerSettingVersion[]>;

  /**
   * Every waiting change of one setting: uncancelled, with a start after `now`; by seller, each with the
   * number it follows.
   */
  waiting(
    market: MarketContext,
    setting: SellerSetting,
    now: Temporal.Instant,
  ): Promise<readonly { readonly version: SellerSettingVersion; readonly before: number | null }[]>;

  /** Records that a version started; false when another run did. */
  recordStart(
    market: MarketContext,
    id: Id<'SellerSettingVersion'>,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /** The versions a seller may still have to be told of: waiting, started or cancelled since `since`. */
  recent(market: MarketContext, since: Temporal.Instant): Promise<readonly SellerSettingVersion[]>;

  /**
   * The sellers a change of the Market's value at `at` never reaches: they have a value of their own then
   * and nothing planned takes it away later.
   */
  keepingOwn(
    market: MarketContext,
    setting: SellerSetting,
    at: Temporal.Instant,
  ): Promise<ReadonlySet<Id<'Seller'>>>;

  /** The sellers that have a value of their own for a setting at an instant. */
  havingOwn(
    market: MarketContext,
    setting: SellerSetting,
    at: Temporal.Instant,
  ): Promise<ReadonlySet<Id<'Seller'>>>;
}

export const SELLER_SETTING_REPOSITORY = Symbol('SELLER_SETTING_REPOSITORY');
