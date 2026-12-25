import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { CardComparisonFailure, CardComparisonRequest, CardMatch } from '../contracts';
import type { PaymentsDependencies } from './payments-dependencies';
import type { PaymentIntentSnapshot } from './ports/stripe-intent-reader';

/** How many of the other account's payments are read from Stripe: its newest distinct ones. */
export const MAX_COMPARED_PAYMENTS = 10;

/**
 * Whether an order was paid with a card the other account paid with (R16). Stripe's fingerprint of
 * a card is the same for every payment made with it; it is read now, compared in memory, and never
 * stored, logged or answered. A wallet (Apple Pay, Google Pay) shows a number of its own for the
 * card behind it, so a wallet payment can prove "same" but never "different".
 */
export async function compareOrderCard(
  deps: Pick<PaymentsDependencies, 'ordering' | 'reader'>,
  context: CallContext,
  request: CardComparisonRequest,
): Promise<Result<CardMatch, CardComparisonFailure>> {
  const refs = await deps.ordering.comparablePayments(context, request);
  if (!refs.ok) return refs;
  const { order, otherAccount } = refs.value;
  const others = [...new Set(otherAccount)].slice(0, MAX_COMPARED_PAYMENTS);
  if (order === null || others.length === 0) return ok('unknown');

  const cardOf = async (ref: string) => {
    const read = await deps.reader.readPaymentIntent(ref);
    return read.ok && read.value.metadataMarketId === context.market.marketId ? read.value : null;
  };
  const one = await cardOf(order);
  if (one === null || one.metadataOrderId !== request.orderId || one.cardFingerprint === null) {
    return ok('unknown');
  }
  const cards = await Promise.all(others.map(cardOf));
  if (cards.some((card) => card?.cardFingerprint === one.cardFingerprint)) return ok('same');
  const plain = (card: PaymentIntentSnapshot | null) =>
    card !== null && card.cardFingerprint !== null && !card.cardIsWallet;
  return ok(plain(one) && cards.every(plain) ? 'different' : 'unknown');
}
