import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { AcceptanceRules } from '../../domain/acceptance';

/** The Market's rules of paying with store credit, in minor units ({@link OrderingPolicy.storeCredit}). */
export interface StoreCreditRules {
  readonly minimumCardMinor: bigint;
  readonly confirmAboveMinor: bigint;
}

/** The Market settings ordering reads. */
export interface OrderingPolicy {
  /**
   * The storefront page Stripe sends the customer back to after a bank check (3D Secure) done as a
   * full-page redirect, or null when the Market has none (then no checkout).
   */
  returnUrl(market: MarketContext, orderId: string): string | null;
  /**
   * How many minutes an order placed now waits for its payment (its `payBy`), as the admin set it.
   * Null when it cannot be read: checkout then opens no order. The order keeps its own `payBy`, so
   * nothing that looks at an order placed earlier may read this.
   */
  paymentWindowMinutes(context: CallContext): Promise<number | null>;
  /** How long the goods of an unpaid order are kept for it, in minutes; null: not configured. */
  stockHoldMinutes(market: MarketContext): number | null;
  /**
   * The delivery zone of a postcode for promotions (free shipping and zone audiences, package
   * T2): the code of the Market's ServiceArea that holds it; null when none does, and when the
   * areas cannot be read (fail-closed).
   */
  deliveryZone(market: MarketContext, postcode: string): Promise<string | null>;
  /** The most lines one order takes (the cart's own limit). */
  maxLines(): number;
  /**
   * Whether refunds (with their tax reversal and credit note) are switched on for the Market:
   * `tax.refundCredit.enabled`, off unless set to true (tax step 3).
   */
  refundsEnabled(market: MarketContext): boolean;
  /**
   * Paying with store credit (marketing 3.1): null while it is off. It needs `wallet.spendAtCheckout`
   * and refunds switched on, because a refund must be able to give the credit back.
   * `minimumCardMinor`: the least the card pays when the credit does not cover the whole order.
   * `confirmAboveMinor`: credit above this much within a day needs a recent confirmation of the
   * buyer, not only one of the session (marketing 3.1e).
   */
  storeCredit(market: MarketContext): StoreCreditRules | null;
  /** The Market's currency (ISO 4217): a refund cap is set in it. */
  currency(market: MarketContext): string;
  /**
   * Whether the order document is a numbered tax invoice: `tax.invoice.enabled`, off unless set
   * to true (tax step 4). Off, it is an order confirmation without a number.
   */
  invoicesEnabled(market: MarketContext): boolean;
  /**
   * The Market's acceptance rules (seller accept flow), from the admin's Order acceptance settings
   * (phase 2): whether sellers accept by hand (`enabled`) or the platform accepts at payment, the
   * deadlines, the business hours and the ready grace. Null when they cannot be read: the caller
   * acts on no guess (the payment confirmation retries; the deadline jobs wait for the next run).
   * Read by the system actor (the confirmation and the jobs).
   */
  acceptanceRules(context: CallContext): Promise<AcceptanceRules | null>;
  /**
   * Within how many local days a closed store must open to take a pickup order (ADR-0064 decision
   * 4), as the admin set it. Null when it cannot be read: checkout then answers unavailable. For a
   * request of the Market, read only while the stores' own hours are on; no job reads it.
   */
  pickupDaysAhead(context: CallContext): Promise<number | null>;
}

export const ORDERING_POLICY = Symbol('ORDERING_POLICY');
