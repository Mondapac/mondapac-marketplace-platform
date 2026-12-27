import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { stripeKeyNow, type StripeKeySource } from '../../../platform/stripe/stripe-keys';
import type {
  PaymentFeeSnapshot,
  PaymentIntentSnapshot,
  ReadFailure,
  StripeIntentReader,
} from '../application/ports/stripe-intent-reader';
import { balanceTransactionFee } from './stripe-balance-transaction';

/** How long one Stripe call may take before it counts as failed. */
export const STRIPE_READ_TIMEOUT_MS = 10_000;
const STRIPE_API = 'https://api.stripe.com';
const INTENT_ID = /^pi_[A-Za-z0-9_]{1,200}$/;

/** `fetch`, narrowed to what the reader uses, so tests can pass a fake. */
export type StripeGet = (
  url: string,
  init: {
    method: 'GET';
    headers: Record<string, string>;
    signal: AbortSignal;
    redirect?: 'error';
  },
) => Promise<{ readonly status: number; json(): Promise<unknown> }>;

const UNAVAILABLE: ReadFailure = Object.freeze({ code: 'payment.provider-unavailable' as const });
const REJECTED: ReadFailure = Object.freeze({ code: 'payment.provider-rejected' as const });

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const minor = (value: unknown): bigint | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;

/**
 * Statuses that say nothing about the object asked for: an outage, the rate limit, or our own key
 * refused (401, 403). Those are tried again; the object is never given up for them.
 */
export const isNoAnswer = (status: number): boolean =>
  status >= 500 || status === 429 || status === 401 || status === 403;

/**
 * Reads a PaymentIntent, with its payment method expanded, over Stripe's REST API with `fetch`
 * (no SDK), or with its charge's balance transaction for the fee. One request, never retried here.
 * Only the fields payments needs are kept. Of a card that is its brand, Stripe's fingerprint and
 * whether a wallet paid; its number, expiry and holder are never read. The secret key and Stripe's
 * answer bodies never reach a log or an error: a failure is a code only.
 */
export class StripePaymentIntentReader implements StripeIntentReader {
  constructor(
    private readonly keySource: StripeKeySource,
    private readonly fetchFn: StripeGet = (url, init) => fetch(url, init),
    private readonly timeoutMs: number = STRIPE_READ_TIMEOUT_MS,
  ) {}

  /** The key that counts now; a saved one can be replaced or taken away at any time. */
  private get secretKey(): string | null {
    return stripeKeyNow(this.keySource);
  }

  async readPaymentIntent(intentId: string) {
    if (!INTENT_ID.test(intentId)) return err(REJECTED);
    const body = await this.get(`/v1/payment_intents/${intentId}?expand[]=payment_method`);
    if (!body.ok) return body;
    const snapshot = toIntentSnapshot(body.value);
    return snapshot === null ? err(UNAVAILABLE) : ok(snapshot);
  }

  async readPaymentFee(intentId: string) {
    if (!INTENT_ID.test(intentId)) return err(REJECTED);
    const body = await this.get(
      `/v1/payment_intents/${intentId}?expand[]=latest_charge.balance_transaction`,
    );
    return body.ok ? toFeeSnapshot(body.value) : body;
  }

  private async get(path: string): Promise<Result<unknown, ReadFailure>> {
    if (this.secretKey === null) return err(UNAVAILABLE);
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), this.timeoutMs);
    let body: unknown;
    try {
      const response = await this.fetchFn(`${STRIPE_API}${path}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.secretKey}` },
        signal: timeout.signal,
      });
      if (isNoAnswer(response.status)) return err(UNAVAILABLE);
      if (response.status >= 400) return err(REJECTED);
      body = await response.json();
    } catch {
      return err(UNAVAILABLE);
    } finally {
      clearTimeout(timer);
    }
    return ok(body);
  }
}

/** Stripe's PaymentIntent, narrowed; null when it is not a well-formed PaymentIntent. */
function toIntentSnapshot(body: unknown): PaymentIntentSnapshot | null {
  if (
    !isObject(body) ||
    body.object !== 'payment_intent' ||
    typeof body.id !== 'string' ||
    !INTENT_ID.test(body.id) ||
    typeof body.livemode !== 'boolean' ||
    typeof body.status !== 'string' ||
    typeof body.currency !== 'string'
  ) {
    return null;
  }
  const amountCapturable = minor(body.amount_capturable);
  const amountReceived = minor(body.amount_received);
  if (amountCapturable === null || amountReceived === null) return null;
  const metadata = isObject(body.metadata) ? body.metadata : {};
  const method = body.payment_method;
  const card = isObject(method) && isObject(method.card) ? method.card : null;
  return {
    id: body.id,
    livemode: body.livemode,
    status: body.status,
    currency: body.currency,
    amountCapturable,
    amountReceived,
    metadataOrderId: text(metadata.order_id),
    metadataMarketId: text(metadata.market_id),
    metadataPaymentFlow: text(metadata.payment_flow),
    paymentMethodType: isObject(method) ? text(method.type) : null,
    cardBrand: card === null ? null : text(card.brand),
    cardFingerprint: card === null ? null : text(card.fingerprint),
    cardIsWallet: isObject(card?.wallet),
  };
}

/** The fee of the PaymentIntent's charge; no fee yet while the charge or its transaction is not there. */
function toFeeSnapshot(body: unknown): Result<PaymentFeeSnapshot, ReadFailure> {
  if (
    !isObject(body) ||
    body.object !== 'payment_intent' ||
    typeof body.id !== 'string' ||
    typeof body.livemode !== 'boolean' ||
    typeof body.status !== 'string'
  ) {
    return err(UNAVAILABLE);
  }
  const metadata = isObject(body.metadata) ? body.metadata : {};
  const snapshot = {
    id: body.id,
    livemode: body.livemode,
    metadataOrderId: text(metadata.order_id),
    metadataMarketId: text(metadata.market_id),
  };
  const charge = body.latest_charge;
  if (
    body.status !== 'succeeded' ||
    !isObject(charge) ||
    charge.captured !== true ||
    charge.balance_transaction === null ||
    charge.balance_transaction === undefined
  ) {
    return ok({ ...snapshot, fee: null });
  }
  const fee = balanceTransactionFee(charge.balance_transaction);
  return fee === null ? err(REJECTED) : ok({ ...snapshot, fee });
}
