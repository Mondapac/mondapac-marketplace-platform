import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import type { FoundDifference, NotRunReason, StripeCheckName } from '../../domain/money-check';

export type MoneyCheckAnswer =
  | {
      readonly state: 'done';
      readonly compared: number;
      readonly differences: readonly FoundDifference[];
    }
  | { readonly state: 'not-run'; readonly reason: NotRunReason };

export interface MoneyCheckDay {
  /** The checks that were asked for. */
  readonly checks: Readonly<Partial<Record<StripeCheckName, MoneyCheckAnswer>>>;
  /** The instruction keys (payout ids) whose transfers moved at Stripe in the window. */
  readonly movedTransferKeys: readonly string[];
  /** Stripe's transfers of ours whose event never came to payments. */
  readonly learnableTransfers: readonly string[];
}

/** What was found before; `unknown`: it cannot be judged now. */
export type LookAgainAnswer =
  | {
      readonly differences: readonly FoundDifference[];
      /** As in {@link MoneyCheckDay.learnableTransfers}. */
      readonly learnableTransfer: string | null;
    }
  | 'unknown';

/** payments' comparison of our books with Stripe, called as the system. */
export interface MoneyCheckSource {
  checkDay(
    context: CallContext,
    request: {
      readonly from: Temporal.Instant;
      readonly to: Temporal.Instant;
      readonly checks: readonly StripeCheckName[];
      readonly deadline: Temporal.Instant;
    },
  ): Promise<MoneyCheckDay | 'unavailable'>;

  /** One answer for each difference, in the order asked; at most {@link LOOK_AGAIN_AT_ONCE}. */
  lookAgain(
    context: CallContext,
    differences: readonly FoundDifference[],
    deadline: Temporal.Instant,
  ): Promise<readonly LookAgainAnswer[] | 'unavailable'>;

  /**
   * payments records these transfers as their event would have done. Only once the difference is
   * stored: from then on both books agree. At most {@link LOOK_AGAIN_AT_ONCE}.
   */
  recordTransfers(
    context: CallContext,
    transfers: readonly string[],
    deadline: Temporal.Instant,
  ): Promise<number | 'unavailable'>;
}

/** payments' own bound on one call: differences to look at, or transfers to record. */
export const LOOK_AGAIN_AT_ONCE = 100;

export const MONEY_CHECK_SOURCE = Symbol('COMMISSION_PAYOUTS_MONEY_CHECK_SOURCE');
