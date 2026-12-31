import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { FundingOutcome } from '../../domain/payout';

/** The transfers an admin permitted above the limit that wait for money. */
export interface WaitingAboveLimit {
  /** The one that has waited longest, and its amount. */
  readonly payoutId: Id<'Payout'>;
  readonly amountMinor: bigint;
  /** All of them, this one too. */
  readonly count: number;
}

/** The platform's Stripe balance against what the last run wanted to send, minor units. */
export interface FundingCheck {
  readonly currency: string;
  readonly checkedAt: Temporal.Instant;
  readonly outcome: FundingOutcome;
  /** Null exactly when the balance could not be read. */
  readonly availableMinor: bigint | null;
  readonly pendingMinor: bigint | null;
  /** What the run sent or wanted to send, all payouts together. */
  readonly neededMinor: bigint;
  /** Of that, what waits for money. */
  readonly waitingMinor: bigint;
  readonly waitingCount: number;
  /** What must be added before all of them can go; null when nothing waits or it is not known. */
  readonly missingMinor: bigint | null;
  readonly aboveLimit: WaitingAboveLimit | null;
  /** When Stripe last refused a transfer because the balance was too low. */
  readonly refusedAt: Temporal.Instant | null;
  /** When an alert was last raised, one instant per kind of trouble. */
  readonly shortAlertedAt: Temporal.Instant | null;
  readonly unreadableAlertedAt: Temporal.Instant | null;
}

/** A run's result; without `refusedAt` the stored one stays. */
export interface FundingCheckUpdate extends Omit<FundingCheck, 'refusedAt'> {
  readonly refusedAt?: Temporal.Instant;
}

/** One row per Market and currency (`commission_payouts.payout_funding_checks`): the last check. */
export interface PayoutFundingRepository {
  find(market: MarketContext, currency: string): Promise<FundingCheck | null>;
  save(market: MarketContext, check: FundingCheckUpdate): Promise<void>;
  /** Marks that Stripe refused for lack of balance; does nothing before the first check. */
  noteRefusal(market: MarketContext, currency: string, at: Temporal.Instant): Promise<void>;
}

export const PAYOUT_FUNDING_REPOSITORY = Symbol('PAYOUT_FUNDING_REPOSITORY');
