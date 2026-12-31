import type { MarketContext } from '@mondapac/shared-kernel';
import type { PaymentIntentSnapshot } from './ports/stripe-intent-reader';

/**
 * The order a PaymentIntent, read from Stripe now, was made for: only one of this server's mode and Market,
 * made by the card payment on the MondaPac page, that names an order. Null for any other: its event
 * is never applied.
 */
export function ownCardPaymentOrder(
  intent: PaymentIntentSnapshot,
  intentId: string,
  market: MarketContext,
  liveMode: boolean,
): string | null {
  return intent.id === intentId &&
    intent.livemode === liveMode &&
    intent.metadataPaymentFlow === 'card-intent' &&
    intent.metadataMarketId === market.marketId
    ? intent.metadataOrderId
    : null;
}
