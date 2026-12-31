import type { Temporal } from '@mondapac/shared-kernel';
import type {
  MoneyCheckName,
  StripeChargeFact,
  StripeDisputeFact,
  StripeFeeFact,
  StripeRefundFact,
  StripeTransferFact,
} from '../../domain/money-check';

/** Why Stripe cannot be asked, or did not answer. Never "there is nothing". */
export type StripeSilence = 'no-key' | 'live-mode' | 'provider-unavailable';

export interface Silent {
  readonly kind: 'silent';
  readonly reason: StripeSilence;
}

/** One movement of the platform's Stripe balance and what caused it. */
export interface StripeMovement {
  /** txn_... */
  readonly id: string;
  /**
   * What moved the money. `other`: a movement of the platform's own (a bank payout, a Stripe bill)
   * that no book of ours covers. `unreadable`: a type or an object we do not know, or a fee without
   * an amount.
   */
  readonly cause:
    | { readonly kind: 'charge'; readonly charge: StripeChargeFact }
    | { readonly kind: 'refund'; readonly refund: StripeRefundFact }
    | { readonly kind: 'transfer'; readonly transfer: StripeTransferFact }
    | { readonly kind: 'dispute'; readonly dispute: StripeDisputeFact }
    | { readonly kind: 'other' | 'unreadable' };
  /** Null with `other` and `unreadable`. */
  readonly fee: StripeFeeFact | null;
  /**
   * The checks that must tell that this movement cannot be read: the one its type belongs to, so that
   * it never says "agrees" over money it could not see, and always the one of the fees.
   */
  readonly unreadableFor: readonly MoneyCheckName[];
}

export type MovementPage =
  | {
      readonly kind: 'page';
      readonly movements: readonly StripeMovement[];
      /** Pass it as `after`; null on the last page. */
      readonly next: string | null;
    }
  | Silent;

export type StripeRead<T> =
  | { readonly kind: 'found'; readonly value: T }
  /** Stripe says it has no such object (`resource_missing`), not merely that a page is not there. */
  | { readonly kind: 'missing' }
  | { readonly kind: 'unreadable' }
  | Silent;

/**
 * What the money check reads of Stripe: GET only, with the key of this server's mode, and nothing of a card,
 * a buyer or a payout account except the id the money went to.
 */
export interface StripeMoneyReader {
  /** The movements created in `[from, to)`, newest first, 100 a page. */
  movements(
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    after: string | null,
  ): Promise<MovementPage>;

  /** A captured payment by its charge (ch_, py_) or its PaymentIntent (pi_). */
  charge(ref: string): Promise<StripeRead<StripeChargeFact>>;
  refund(ref: string): Promise<StripeRead<StripeRefundFact>>;
  transfer(ref: string): Promise<StripeRead<StripeTransferFact>>;
  /** A dispute (dp_, du_) with the money the bank took and gave back. */
  dispute(ref: string): Promise<StripeRead<StripeDisputeFact>>;
  /** One balance movement (txn_) with what caused it and its fee. */
  movement(ref: string): Promise<StripeRead<StripeMovement>>;
}

export const STRIPE_MONEY_READER = Symbol('STRIPE_MONEY_READER');
