import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  DatedPayoutTerms,
  firstPayoutNumbers,
  PAYOUT_SETTINGS,
  type DatedPayoutNumbers,
  type PayoutSetting,
} from '../domain/payout-settings';
import type { DatedValue } from '../domain/market-commission';
import type { MarketPayoutTermsConfig } from '../domain/payout-terms';
import type { MarketCommissionRepository } from './ports/market-commission.repository';
import type { PayoutTermsPolicy } from './ports/payout-terms-policy';
import type { SellerSettingRepository } from './ports/seller-setting.repository';

/** The Market's payout numbers through time, with what only the Market file says. */
export interface MarketPayoutNumbers {
  readonly general: DatedPayoutNumbers<number>;
  readonly config: MarketPayoutTermsConfig;
}

const bySetting = <T>(of: (setting: PayoutSetting) => T): Record<PayoutSetting, T> =>
  Object.fromEntries(PAYOUT_SETTINGS.map((setting) => [setting, of(setting)])) as Record<
    PayoutSetting,
    T
  >;

/**
 * The one way to read a seller's payout terms (ADR-0077): the seller's own dated values over the Market's,
 * and the Market file's for a setting without a version. Read once inside the caller's open unit, then
 * asked for an instant: an order's hold days are those of the moment it was placed, a payout's schedule
 * and minimum those of its slot. Null, there or here: unusable terms, on which nothing is anchored or paid.
 */
export class PayoutTermsResolver {
  constructor(
    private readonly policy: PayoutTermsPolicy,
    private readonly market: Pick<MarketCommissionRepository, 'payoutNumbers'>,
    private readonly sellers: Pick<SellerSettingRepository, 'numbersOf'>,
  ) {}

  /** The most a minimum may be in this Market, or null when the Market has no payout terms. */
  minimumCap(market: MarketContext): number | null {
    return this.policy.marketTerms(market)?.minimumMinorCap ?? null;
  }

  async marketNumbers(market: MarketContext): Promise<MarketPayoutNumbers | null> {
    const config = this.policy.marketTerms(market);
    const first = config === null ? null : firstPayoutNumbers(config);
    if (config === null || first === null) return null;
    const stored = await this.market.payoutNumbers(market);
    // Once a setting has a version the Market file is never read for it again.
    const general = bySetting<readonly DatedValue<number>[]>((setting) =>
      stored[setting].length === 0 ? [{ startsAt: null, value: first[setting] }] : stored[setting],
    );
    return { general, config };
  }

  async read(market: MarketContext, sellerId: Id<'Seller'>): Promise<DatedPayoutTerms | null> {
    const numbers = await this.marketNumbers(market);
    if (numbers === null) return null;
    const { minimumMinorCap, firstPayoutManual } = numbers.config;
    return new DatedPayoutTerms(numbers.general, await this.sellers.numbersOf(market, sellerId), {
      minimumCap: minimumMinorCap,
      firstPayoutManual,
    });
  }
}

export const PAYOUT_TERMS_RESOLVER = Symbol('PAYOUT_TERMS_RESOLVER');
