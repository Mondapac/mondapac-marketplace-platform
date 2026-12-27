import type { MarketContext, Temporal } from '@mondapac/shared-kernel';

/**
 * The numbers of the wallet an admin sets in Settings (commission and money settings, PR 6). Market
 * config `wallet` holds the starting value of each.
 */
export interface WalletLimits {
  /** The most one customer wallet may hold (available plus held), in minor units. */
  readonly balanceCapMinor: bigint;
  /** Promo credit expires this many calendar months after the grant. */
  readonly promoExpiryMonths: number;
  /** The most one admin grant may be without a second approval, in minor units. */
  readonly adminIssueCapMinor: bigint;
  /** The most one admin may issue per day without a second approval. */
  readonly adminDailyCapMinor: bigint;
  /** A pending admin credit request expires this many calendar days after it was made. */
  readonly adminRequestExpiryDays: number;
  /** Promo lots expiring within this many days are shown as "expiring soon". */
  readonly expiringSoonDays: number;
  /** Credit above this much within 24 hours needs a recent confirmation of the buyer (3.1e). */
  readonly spendConfirmAboveMinor: bigint;
}

/** What an admin cannot change: the Market's money, its zone and the switch of the release. */
export interface WalletSettings {
  readonly currency: string;
  readonly timeZone: string;
  /** Checkout takes store credit in this Market: the switch `ordering` pays by (marketing 3.1). */
  readonly spendsAtCheckout: boolean;
}

export interface WalletPolicy {
  /** Null when the Market has no wallet settings: the wallet is unavailable (fail closed). */
  settings(market: MarketContext): WalletSettings | null;
  /** The starting values of the numbers, in force until an admin changes one; null as `settings`. */
  startingLimits(market: MarketContext): WalletLimits | null;
}

export const WALLET_POLICY = Symbol('WALLET_POLICY');

/**
 * The numbers in force at an instant, read in the open unit. A failed read or a damaged row throws:
 * no caller goes on with the starting value instead.
 */
export interface WalletLimitsReader {
  inForceAt(market: MarketContext, at: Temporal.Instant): Promise<WalletLimits>;
}

export const WALLET_LIMITS_READER = Symbol('WALLET_LIMITS_READER');
