import type { MarketContext, Money } from '@mondapac/shared-kernel';

/** The Market file's limits on money to sellers, as an admin sees them. They change with a release only. */
export interface SafetyLimits {
  /** The most one transfer may be, and the day's total that raises an alert; null: no payments yet. */
  readonly largestTransfer: Money | null;
  readonly dailyAlert: Money | null;
  /** The wait after a seller changed its bank account; null: none configured. */
  readonly bankChangeWaitHours: number | null;
  /** Whether the first payout of a new seller waits for an admin; null: no payout terms. */
  readonly firstPayoutByAdmin: boolean | null;
}

export interface SafetyLimitsReader {
  of(market: MarketContext): SafetyLimits;
}

export const SAFETY_LIMITS = Symbol('COMMISSION_PAYOUTS_SAFETY_LIMITS');
