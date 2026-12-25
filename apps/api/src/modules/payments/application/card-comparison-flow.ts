import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { CardComparisonFailure, CardComparisonRequest, CardMatch } from '../contracts';
import type { ComparablePayments } from '../../ordering';
import type { PaymentsDependencies } from './payments-dependencies';
import type { PaymentIntentSnapshot } from './ports/stripe-intent-reader';

/** How many of the other account's payments are read from Stripe: its newest distinct ones. */
export const MAX_COMPARED_PAYMENTS = 10;
/** Read together, so that a check never takes much of the rate live payments need. */
const READ_TOGETHER = 5;
/**
 * The whole check has this long: it runs inside an event handler, whose budget is 20 s. What Stripe
 * has not answered by then is `unread`.
 */
export const COMPARISON_DEADLINE_MS = 6_000;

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
  let timer: NodeJS.Timeout | undefined;
  // Set at the deadline, so that nobody goes on reading for an answer nobody waits for.
  const check = { expired: false };
  const deadline = new Promise<CardMatch>((resolve) => {
    timer = setTimeout(() => {
      check.expired = true;
      resolve('unread');
    }, COMPARISON_DEADLINE_MS);
  });
  try {
    return ok(
      await Promise.race([matchCards(deps, context, request, refs.value, check), deadline]),
    );
  } finally {
    clearTimeout(timer);
  }
}

async function matchCards(
  deps: Pick<PaymentsDependencies, 'reader'>,
  context: CallContext,
  request: CardComparisonRequest,
  { order, otherAccount }: ComparablePayments,
  check: { readonly expired: boolean },
): Promise<CardMatch> {
  const others = [...new Set(otherAccount)].slice(0, MAX_COMPARED_PAYMENTS);
  if (order === null || others.length === 0) return 'unknown';

  let allRead = true;
  const cardOf = async (ref: string) => {
    const read = await deps.reader.readPaymentIntent(ref);
    if (!read.ok) allRead = false;
    return read.ok && read.value.metadataMarketId === context.market.marketId ? read.value : null;
  };
  const one = await cardOf(order);
  if (one === null || one.metadataOrderId !== request.orderId || one.cardFingerprint === null) {
    return allRead ? 'unknown' : 'unread';
  }
  const plain = (card: PaymentIntentSnapshot | null) =>
    card !== null && card.cardFingerprint !== null && !card.cardIsWallet;
  let allPlain = plain(one);
  for (let from = 0; from < others.length; from += READ_TOGETHER) {
    if (check.expired) return 'unread';
    const cards = await Promise.all(others.slice(from, from + READ_TOGETHER).map(cardOf));
    if (cards.some((card) => card?.cardFingerprint === one.cardFingerprint)) return 'same';
    allPlain &&= cards.every(plain);
  }
  if (!allRead) return 'unread';
  return allPlain ? 'different' : 'unknown';
}
