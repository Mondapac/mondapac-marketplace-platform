import type { Temporal } from '@mondapac/shared-kernel';
import type { AccountFeeEntry, AccountFeeType } from '../../domain/account-fee';
import type { StripeSilence } from './stripe-money-reader';

export type AccountFeePage =
  | {
      readonly kind: 'page';
      readonly fees: readonly AccountFeeEntry[];
      /** Pass it as `after`; null on the last page. */
      readonly next: string | null;
    }
  /** Stripe answered, and one bill of the page cannot be understood. */
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'silent'; readonly reason: StripeSilence };

/** Stripe's own bills on the platform account; GET only. */
export interface StripeAccountFeeReader {
  /** The bills of one type created in `[from, to)`, newest first, 100 a page; `from` null: all. */
  accountFees(
    type: AccountFeeType,
    window: { readonly from: Temporal.Instant | null; readonly to: Temporal.Instant },
    after: string | null,
  ): Promise<AccountFeePage>;
}

export const STRIPE_ACCOUNT_FEE_READER = Symbol('STRIPE_ACCOUNT_FEE_READER');
