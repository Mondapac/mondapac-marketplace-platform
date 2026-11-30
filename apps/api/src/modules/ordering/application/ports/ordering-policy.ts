import type { MarketContext } from '@mondapac/shared-kernel';
import type { AcceptanceRules } from '../../domain/acceptance';

/** The Market settings ordering reads. */
export interface OrderingPolicy {
  /**
   * The storefront page Stripe sends the customer back to after a bank check (3D Secure) done as a
   * full-page redirect, or null when the Market has none (then no checkout).
   */
  returnUrl(market: MarketContext, orderId: string): string | null;
  /**
   * How long a new order waits for its payment, in milliseconds: its `payBy`, the end of its stock
   * hold's payment window, and what the safety sweep counts from.
   */
  paymentWindowMs(): number;
  /**
   * The delivery zone of a postcode for promotions (free shipping and zone audiences, package
   * T2): the code of the Market's ServiceArea that holds it; null when none does.
   */
  deliveryZone(market: MarketContext, postcode: string): string | null;
  /** The most lines one order takes (the cart's own limit). */
  maxLines(): number;
  /**
   * Whether refunds (with their tax reversal and credit note) are switched on for the Market:
   * `tax.refundCredit.enabled`, off unless set to true (tax step 3).
   */
  refundsEnabled(market: MarketContext): boolean;
  /** The Market's currency (ISO 4217): a refund cap is set in it. */
  currency(market: MarketContext): string;
  /**
   * Whether the order document is a numbered tax invoice: `tax.invoice.enabled`, off unless set
   * to true (tax step 4). Off, it is an order confirmation without a number.
   */
  invoicesEnabled(market: MarketContext): boolean;
  /**
   * The Market's seller acceptance rules (`ordering.acceptance`): whether paid seller orders wait
   * for their seller, and the deadlines. Null when the Market has none: the step is off (a paid
   * seller order is accepted at payment).
   */
  acceptanceRules(market: MarketContext): AcceptanceRules | null;
}

export const ORDERING_POLICY = Symbol('ORDERING_POLICY');
