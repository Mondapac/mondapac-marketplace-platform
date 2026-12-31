import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { stripeKeyNow, type StripeKeySource } from '../../../platform/stripe/stripe-keys';
import { isLiveStripeKey, isStripeApiKey } from '../../../platform/config/stripe-mode';
import type {
  CheckoutGateway,
  CardPaymentAnswer,
  CardPaymentFailure,
  ConfirmationTokenFacts,
  GatewayFailure,
  PayByCardRequest,
  PaymentIntentState,
  RefundAnswer,
  RefundCallRequest,
} from '../application/ports/checkout-gateway';

/** How long one Stripe call may take before it counts as failed. */
export const STRIPE_TIMEOUT_MS = 10_000;
const STRIPE_API = 'https://api.stripe.com';

/** `fetch`, narrowed to what the adapter uses, so tests can pass a fake. */
export type StripeFetch = (
  url: string,
  init: {
    method: 'POST' | 'GET';
    headers: Record<string, string>;
    body?: string;
    signal: AbortSignal;
  },
) => Promise<{ readonly status: number; json(): Promise<unknown> }>;

const UNAVAILABLE: GatewayFailure = Object.freeze({
  code: 'payment.provider-unavailable' as const,
});
const REJECTED: GatewayFailure = Object.freeze({ code: 'payment.provider-rejected' as const });
const REFUND_ID = /^re_[A-Za-z0-9_]{1,200}$/;
const CONFIRMATION_TOKEN = /^ctoken_[A-Za-z0-9_]{1,200}$/;
const INTENT_ID = /^pi_[A-Za-z0-9_]{1,200}$/;
const CLIENT_SECRET = /^pi_[A-Za-z0-9_]{1,200}_secret_[A-Za-z0-9_]{1,200}$/;
const CARD_BRAND = /^[a-z_]{1,32}$/;
/** The tag on every PaymentIntent this flow makes; the webhook worker acts on tagged ones only. */
export const CARD_FLOW_TAG = 'card-intent';

/** A status other than `succeeded`, narrowed as {@link PaymentIntentState} (fail closed). */
function intentState(status: unknown): PaymentIntentState {
  switch (status) {
    case 'requires_payment_method':
    case 'requires_confirmation':
    case 'requires_action':
      return 'unpaid';
    case 'canceled':
      return 'cancelled';
    default:
      return 'money-moving';
  }
}

/**
 * What is left of the money of a `succeeded` PaymentIntent, from its expanded charge; null when the
 * answer does not say it (never guessed: such a payment may have been refunded).
 */
function takenState(received: unknown, charge: unknown): PaymentIntentState | null {
  if (typeof charge !== 'object' || charge === null) return null;
  const { object, amount_refunded: back, disputed } = charge as Record<string, unknown>;
  if (
    object !== 'charge' ||
    typeof disputed !== 'boolean' ||
    !Number.isSafeInteger(received) ||
    !Number.isSafeInteger(back) ||
    (received as number) <= 0 ||
    (back as number) < 0
  ) {
    return null;
  }
  if ((back as number) >= (received as number)) return 'returned';
  return back === 0 && !disputed ? 'taken' : 'part-returned';
}

/**
 * How much of a charge the bank took back for good, from the list of its disputes: the `lost` ones.
 * Null while the bank can still decide (an open dispute, a status Stripe adds later), and for an answer
 * that does not say it all: then a person or a later read decides. A won dispute took nothing.
 */
function lostToBank(list: Record<string, unknown>, intentId: string, currency: unknown) {
  if (list.object !== 'list' || list.has_more !== false || !Array.isArray(list.data)) return null;
  let lost = 0;
  for (const dispute of list.data as unknown[]) {
    if (typeof dispute !== 'object' || dispute === null) return null;
    const row = dispute as Record<string, unknown>;
    if (row.object !== 'dispute' || row.payment_intent !== intentId) return null;
    if (row.status === 'won') continue;
    if (row.status !== 'lost' || row.currency !== currency) return null;
    if (!Number.isSafeInteger(row.amount) || (row.amount as number) <= 0) return null;
    lost += row.amount as number;
  }
  return lost;
}

/**
 * Stripe's refund object as {@link RefundAnswer}. Only `succeeded` is money back (Hassan M1);
 * `pending` and `requires_action` are read again later; `failed` and `canceled` gave nothing
 * back. Anything else, or no refund id, is not an answer.
 */
function refundAnswer(
  answer: Result<Record<string, unknown>, GatewayFailure>,
): Result<RefundAnswer, GatewayFailure> {
  if (!answer.ok) return answer;
  const { id, status } = answer.value;
  if (typeof id !== 'string' || !REFUND_ID.test(id)) return err(UNAVAILABLE);
  if (status === 'succeeded') return ok({ refundId: id, status: 'succeeded' });
  if (status === 'pending' || status === 'requires_action') {
    return ok({ refundId: id, status: 'pending' });
  }
  if (status === 'failed' || status === 'canceled') return ok({ refundId: id, status: 'failed' });
  return err(UNAVAILABLE);
}

/**
 * Stripe's PaymentIntents over its REST API with `fetch` (no SDK). One request per call, never
 * retried here (the equivalent of `maxNetworkRetries: 0`): a caller that retries sends the same
 * idempotency key. Manual capture: the card payment on the MondaPac page authorises the card,
 * `capture` takes the money once ordering has committed the stock. Card (with Apple Pay and
 * Google Pay) only; no eftpos: the PaymentIntent names a payment method configuration that allows
 * only those, and without one no payment is started.
 *
 * The secret key, the client secret and Stripe's answer bodies never reach a log or an error: a
 * failure is a code only.
 */
/** Stripe does not take the key (cancelled there, not replaced here yet): it judged nothing else. */
const isKeyRefused = (status: number): boolean => status === 401 || status === 403;

/** A Stripe payment method configuration id; the same shape app-config accepts. */
const PAYMENT_METHOD_CONFIGURATION = /^pmc_[A-Za-z0-9]{8,64}$/;

export class StripeCheckoutGateway implements CheckoutGateway {
  constructor(
    private readonly keySource: StripeKeySource,
    private readonly configurationSource: StripeKeySource,
    private readonly fetchFn: StripeFetch = (url, init) => fetch(url, init),
    private readonly timeoutMs: number = STRIPE_TIMEOUT_MS,
  ) {}

  /** The key that counts now; a saved one can be replaced or taken away at any time. */
  private get secretKey(): string | null {
    return stripeKeyNow(this.keySource);
  }

  /**
   * Why no money call is made with the key of now, or null. No key is a pause, not an answer: an
   * admin can take it away and bring one back, and a refund must wait for that. Anything else than a
   * secret or restricted key is refused for good. A key of the other mode never gets here (`stripeKeysFrom`).
   */
  private withoutKey(): GatewayFailure | null {
    if (this.secretKey === null) return UNAVAILABLE;
    return isStripeApiKey(this.secretKey) ? null : REJECTED;
  }

  /** Whether Stripe's answer is of the mode of the key in use: real money for a live key only. */
  private isOwnMode(livemode: unknown): livemode is boolean {
    return livemode === isLiveStripeKey(this.secretKey);
  }

  async capture(paymentIntentId: string, idempotencyKey: string) {
    return this.intentCall(paymentIntentId, 'capture', idempotencyKey);
  }

  /**
   * `GET /v1/payment_intents/<id>` with its charge, narrowed to {@link PaymentIntentState}. An answer for another
   * object or id is not an answer; a state Stripe adds later counts as `money-moving`, so an
   * expiry never cancels what it does not know (fail closed).
   */
  async paymentIntentState(
    paymentIntentId: string,
  ): Promise<Result<PaymentIntentState, GatewayFailure>> {
    if (!INTENT_ID.test(paymentIntentId)) return err(REJECTED);
    const read = await this.post(
      `/v1/payment_intents/${paymentIntentId}?expand[]=latest_charge`,
      null,
      null,
    );
    if (!read.ok) return read;
    const {
      object,
      id,
      status,
      currency,
      amount_received: received,
      latest_charge: charge,
    } = read.value;
    if (object !== 'payment_intent' || id !== paymentIntentId) return err(UNAVAILABLE);
    if (status !== 'succeeded') return ok(intentState(status));
    const taken = takenState(received, charge);
    if (taken === null) return err(UNAVAILABLE);
    const { disputed, amount_refunded: back } = charge as Record<string, unknown>;
    if (taken !== 'part-returned' || disputed !== true) return ok(taken);
    // A dispute the buyer won took the money back for good, though no refund says so: the order it
    // paid for must not wait for ever. Any other dispute is left as it is.
    const disputes = await this.post(
      `/v1/disputes?payment_intent=${paymentIntentId}&limit=100`,
      null,
      null,
    );
    if (!disputes.ok) return disputes;
    const lost = lostToBank(disputes.value, paymentIntentId, currency);
    return ok(
      lost !== null && lost + (back as number) >= (received as number) ? 'returned' : taken,
    );
  }

  async voidAuthorisation(paymentIntentId: string, idempotencyKey: string) {
    return this.intentCall(paymentIntentId, 'cancel', idempotencyKey);
  }

  /**
   * `POST /v1/refunds` for part of the captured PaymentIntent. Refused here, without a call, unless
   * there is a secret or restricted key; with a live one the buyer gets real money back (ADR-0086).
   */
  async refund(request: RefundCallRequest) {
    const refused = this.withoutKey();
    if (refused !== null) return err(refused);
    if (!/^pi_[A-Za-z0-9_]{1,200}$/.test(request.paymentIntentId) || request.amount <= 0n) {
      return err(REJECTED);
    }
    const form = new URLSearchParams();
    form.set('payment_intent', request.paymentIntentId);
    form.set('amount', request.amount.toString());
    form.set('metadata[order_id]', request.orderId);
    form.set('metadata[refund_id]', request.refundId);
    form.set('metadata[market_id]', request.marketId);
    return refundAnswer(await this.post('/v1/refunds', form, request.idempotencyKey));
  }

  /**
   * Never `rejected` (Hassan M1-R): Stripe already made this refund, so a refusal here (a live or
   * rotated key, a 401 or 404) says nothing about the money and must keep the refund pending.
   */
  async refundStatus(stripeRefundId: string) {
    if (this.withoutKey() !== null) return err(UNAVAILABLE);
    if (!REFUND_ID.test(stripeRefundId)) return err(UNAVAILABLE);
    const read = await this.post(`/v1/refunds/${stripeRefundId}`, null, null);
    const answer = read.ok ? read : err(UNAVAILABLE);
    // Another refund than the one asked for is not an answer.
    if (answer.ok && answer.value.id !== stripeRefundId) return err(UNAVAILABLE);
    return refundAnswer(answer);
  }

  /**
   * `GET /v1/confirmation_tokens/<id>`: the brand of the card the buyer's browser tokenised.
   * Refused (no call) without a usable key; a token of the other mode than the key's is refused too.
   */
  async readConfirmationToken(
    confirmationToken: string,
  ): Promise<Result<ConfirmationTokenFacts, GatewayFailure>> {
    const refused = this.withoutKey();
    if (refused !== null) return err(refused);
    if (!CONFIRMATION_TOKEN.test(confirmationToken)) return err(REJECTED);
    const read = await this.post(`/v1/confirmation_tokens/${confirmationToken}`, null, null);
    if (!read.ok) return read;
    const body = read.value;
    const preview = body.payment_method_preview;
    if (
      body.object !== 'confirmation_token' ||
      body.id !== confirmationToken ||
      typeof body.livemode !== 'boolean' ||
      typeof preview !== 'object' ||
      preview === null
    ) {
      return err(UNAVAILABLE);
    }
    if (!this.isOwnMode(body.livemode)) return err(REJECTED);
    const { type, card } = preview as { type?: unknown; card?: unknown };
    const brand =
      typeof card === 'object' && card !== null ? (card as { brand?: unknown }).brand : undefined;
    return ok({
      methodType: typeof type === 'string' ? type : '',
      cardBrand: typeof brand === 'string' && CARD_BRAND.test(brand) ? brand : null,
    });
  }

  /**
   * `POST /v1/payment_intents` with `confirm=true`: manual capture, the order's own amount, cards
   * only through the Market's payment method configuration. One request, never
   * retried here; the order's key makes a repeat return the same PaymentIntent. A 402 is a card
   * the bank refused; its PaymentIntent id (if Stripe made one) is returned so ordering can cancel
   * it. No card data, token or client secret reaches a log.
   */
  async payByCard(
    request: PayByCardRequest,
  ): Promise<Result<CardPaymentAnswer, CardPaymentFailure>> {
    const refused = this.withoutKey();
    if (refused !== null) return err(refused);
    const configuration = stripeKeyNow(this.configurationSource);
    if (configuration === null || !PAYMENT_METHOD_CONFIGURATION.test(configuration)) {
      return err(UNAVAILABLE);
    }
    if (!CONFIRMATION_TOKEN.test(request.confirmationToken) || request.amount <= 0n) {
      return err(REJECTED);
    }
    const form = new URLSearchParams();
    form.set('amount', request.amount.toString());
    form.set('currency', request.currency.toLowerCase());
    form.set('capture_method', 'manual');
    form.set('confirm', 'true');
    form.set('confirmation_token', request.confirmationToken);
    form.set('payment_method_configuration', configuration);
    form.set('automatic_payment_methods[enabled]', 'true');
    form.set('return_url', request.returnUrl);
    form.set('metadata[order_id]', request.orderId);
    form.set('metadata[market_id]', request.marketId);
    form.set('metadata[payment_flow]', CARD_FLOW_TAG);
    const sent = await this.send('/v1/payment_intents', form, request.idempotencyKey);
    if (!sent.ok) return sent;
    const { status, body } = sent.value;
    if (status === 402) {
      const intent = (body?.error as { payment_intent?: { id?: unknown } } | undefined)
        ?.payment_intent;
      const id = typeof intent?.id === 'string' && INTENT_ID.test(intent.id) ? intent.id : null;
      return err({ code: 'payment.card-declined', paymentIntentId: id });
    }
    if (isKeyRefused(status)) return err(UNAVAILABLE);
    if (status >= 400) return err(REJECTED);
    if (
      body === null ||
      body.object !== 'payment_intent' ||
      typeof body.id !== 'string' ||
      !INTENT_ID.test(body.id) ||
      !this.isOwnMode(body.livemode) ||
      body.currency !== request.currency.toLowerCase() ||
      body.amount !== Number(request.amount)
    ) {
      return err(UNAVAILABLE);
    }
    const metadata = body.metadata as Record<string, unknown> | null;
    if (metadata?.order_id !== request.orderId) return err(UNAVAILABLE);
    switch (body.status) {
      case 'requires_capture':
        return body.amount_capturable === body.amount
          ? ok({ status: 'authorised', paymentIntentId: body.id })
          : err(UNAVAILABLE);
      case 'requires_action':
        return typeof body.client_secret === 'string' && CLIENT_SECRET.test(body.client_secret)
          ? ok({
              status: 'requires-action',
              paymentIntentId: body.id,
              clientSecret: body.client_secret,
            })
          : err(UNAVAILABLE);
      case 'requires_payment_method':
        return err({ code: 'payment.card-declined', paymentIntentId: body.id });
      default:
        // processing, succeeded (automatic capture) and anything new: not what a manual hold is.
        return err({ code: 'payment.provider-unavailable' });
    }
  }

  private async intentCall(
    paymentIntentId: string,
    action: 'capture' | 'cancel',
    idempotencyKey: string,
  ): Promise<Result<true, GatewayFailure>> {
    if (!/^pi_[A-Za-z0-9_]{1,200}$/.test(paymentIntentId)) return err(REJECTED);
    const answer = await this.post(
      `/v1/payment_intents/${paymentIntentId}/${action}`,
      new URLSearchParams(),
      idempotencyKey,
    );
    return answer.ok ? ok(true as const) : answer;
  }

  /**
   * One POST, or a GET without a form. 5xx, a timeout, a network error and a refused key are
   * `unavailable`; any other 4xx is `rejected`.
   */
  private async post(
    path: string,
    form: URLSearchParams | null,
    idempotencyKey: string | null,
  ): Promise<Result<Record<string, unknown>, GatewayFailure>> {
    const sent = await this.send(path, form, idempotencyKey);
    if (!sent.ok) return sent;
    if (isKeyRefused(sent.value.status)) return err(UNAVAILABLE);
    if (sent.value.status >= 400) return err(REJECTED);
    return sent.value.body === null ? err(UNAVAILABLE) : ok(sent.value.body);
  }

  /** The request itself: the status of a 4xx answer and its body are returned for the caller. */
  private async send(
    path: string,
    form: URLSearchParams | null,
    idempotencyKey: string | null,
  ): Promise<Result<{ status: number; body: Record<string, unknown> | null }, GatewayFailure>> {
    if (this.secretKey === null) return err(UNAVAILABLE);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    };
    if (idempotencyKey !== null) headers['Idempotency-Key'] = idempotencyKey;
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), this.timeoutMs);
    try {
      const response = await this.fetchFn(`${STRIPE_API}${path}`, {
        method: form === null ? 'GET' : 'POST',
        headers,
        ...(form === null ? {} : { body: form.toString() }),
        signal: timeout.signal,
      });
      if (response.status >= 500 || response.status === 429 || response.status === 409) {
        return err(UNAVAILABLE);
      }
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      const object =
        typeof body === 'object' && body !== null && !Array.isArray(body)
          ? (body as Record<string, unknown>)
          : null;
      if (response.status < 400 && object === null) return err(UNAVAILABLE);
      return ok({ status: response.status, body: object });
    } catch {
      return err(UNAVAILABLE);
    } finally {
      clearTimeout(timer);
    }
  }
}
