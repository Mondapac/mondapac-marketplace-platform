import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { ExclusiveCommissionRule } from '../../domain/commission';

/**
 * The Market's commission settings (Market config `commissionPayouts`) that are not dated: a failed
 * read of the rates never stops what needs only these, such as posting a paid order.
 */
export interface CommissionSettings {
  /**
   * The tax rate taken out of a tax-inclusive line before commission, in basis points (AU GST
   * 1000), until the tax module gives the exact tax of each line (package 9).
   */
  readonly provisionalTaxRateBps: number;
  readonly currency: string;
  /** The Market's IANA zone: the months of a seller's savings are cut in it (ADR-0005 fallback). */
  readonly timeZone: string;
  /** How many days before the bank's date a seller's own dispute deadline falls (AU 3). */
  readonly sellerDisputeLeadDays: number;
}

export interface CommissionRewardTax {
  /**
   * Whether the tax adviser's answer on commission is in (topic `commission`, the build brief's R12);
   * while it is not, no commission reward is given or used. Ask it before a unit. Throws when it
   * cannot be read.
   */
  rewardsOpen(context: CallContext): Promise<boolean>;
}

/**
 * The values of the Market file that hold until an admin changes them. Only `MarketCommissionReader`
 * reads them: a value that was changed lives in the dated versions (ADR-0077).
 */
export interface FirstCommissionValues {
  /** The rate of a seller without a rate of its own, in basis points (AU 1500). */
  readonly generalRateBps: number;
  /** The lower commission for a seller's exclusive customer; null: none in this Market. */
  readonly exclusiveRule: ExclusiveCommissionRule | null;
}

export interface CommissionPolicy {
  /** Null when the Market has no commission settings. */
  firstValues(market: MarketContext): FirstCommissionValues | null;
  /** Null when the Market has no commission settings: rates are unavailable (fail closed). */
  settings(market: MarketContext): CommissionSettings | null;
}

export const COMMISSION_POLICY = Symbol('COMMISSION_POLICY');
