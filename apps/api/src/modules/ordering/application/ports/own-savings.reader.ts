import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** What one buyer's orders took off, in minor units of the Market's currency. */
export interface OrderSavings {
  readonly goodsMinor: bigint;
  readonly deliveryMinor: bigint;
}

export interface OwnSavingsReader {
  /**
   * The discounts frozen on the buyer's orders paid in `[from, to)`, on goods and on delivery.
   * Cancelled and wholly refunded seller orders are left out, and of the others the refunded
   * units and delivery.
   * Runs in the caller's unit.
   */
  savingsOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ): Promise<OrderSavings>;
}

export const OWN_SAVINGS_READER = Symbol('OWN_SAVINGS_READER');
