import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AccountFeeEntry } from '../../domain/account-fee';

/**
 * `payments.account_fees` and `payments.account_fee_reads` of one Market. Runs inside the caller's
 * unit of work.
 */
export interface AccountFeeStore {
  /** Stores what is not stored yet, in this Market or another; returns how many rows are new. */
  insert(
    market: MarketContext,
    fees: readonly (AccountFeeEntry & { readonly ourId: string })[],
    at: Temporal.Instant,
  ): Promise<number>;

  /** Everything before this instant was read; null when nothing was. */
  readTo(market: MarketContext): Promise<Temporal.Instant | null>;

  moveReadTo(market: MarketContext, to: Temporal.Instant, at: Temporal.Instant): Promise<void>;

  /** What the fees of `[from, to)` in `currency` cost. */
  total(
    market: MarketContext,
    currency: string,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ): Promise<bigint>;
}

export const ACCOUNT_FEE_STORE = Symbol('ACCOUNT_FEE_STORE');
