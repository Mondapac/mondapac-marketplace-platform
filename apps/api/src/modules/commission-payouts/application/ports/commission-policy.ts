import type { MarketContext } from '@mondapac/shared-kernel';
import type { ExclusiveCommissionRule } from '../../domain/commission';

/** The Market's commission settings (Market config `commissionPayouts`). */
export interface CommissionSettings {
  /** The Market rate in basis points (AU 1500). */
  readonly defaultRateBps: number;
  /**
   * The tax rate taken out of a tax-inclusive line before commission, in basis points (AU GST
   * 1000), until the tax module gives the exact tax of each line (package 9).
   */
  readonly provisionalTaxRateBps: number;
  readonly currency: string;
  /** The Market's IANA zone: the months of a seller's savings are cut in it (ADR-0005 fallback). */
  readonly timeZone: string;
  /** The lower commission for a seller's exclusive customer; null: none in this Market. */
  readonly exclusiveCustomer: ExclusiveCommissionRule | null;
  /**
   * Whether the tax adviser's answer on Mondapac-funded reductions is in (`promotions.
   * gstRulingConfirmed`, the build brief's R12); while it is not, no commission reward is given or used.
   */
  readonly rewardsAllowed: boolean;
  /** How many days before the bank's date a seller's own dispute deadline falls (AU 3). */
  readonly sellerDisputeLeadDays: number;
}

export interface CommissionPolicy {
  /** Null when the Market has no commission settings: rates are unavailable (fail closed). */
  settings(market: MarketContext): CommissionSettings | null;
}

export const COMMISSION_POLICY = Symbol('COMMISSION_POLICY');
