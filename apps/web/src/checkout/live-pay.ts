import {
  isInstant,
  PAYMENT_OUTCOME_UNKNOWN,
  type ApiResult,
  type CardPaymentStarted,
  type OrderReferences,
  type OrderRequestBody,
} from '../account/customer-api.ts';
import type { Money, PayAnswer, PayRequest, SellerDeliveryOptions } from '../storefront/types.ts';

// Pay on the real API, from the browser through the same-origin session relay (the CSRF token and
// the session cookie go with it). Pay calls `POST orders/pay` with Stripe's confirmation token (a
// card, or Apple Pay or Google Pay); it is the only way to pay.
// The server prices the order again and never takes a price from here: the delivery quote ids and
// the total and the store credit the buyer saw are only compared with its own. Nothing of the card reaches this site.

/** What live Pay needs; injected so the mapping is tested without a browser or an API. */
export interface LivePayDeps {
  readonly payByCard: (
    order: OrderRequestBody,
    confirmationToken: string | null,
    expectedTotal: Money,
    credit: Money | null,
  ) => Promise<ApiResult<CardPaymentStarted>>;
  /** The bank's check (3D Secure) in Stripe's own frame; `ok` once the card holds the money. */
  readonly handleNextAction: (clientSecret: string) => Promise<'ok' | 'declined' | 'failed'>;
  /** The basket's delivery options for the address again, after a quote moved. */
  readonly readDeliveryOptions: (
    addressId: string,
  ) => Promise<ApiResult<Readonly<Record<string, SellerDeliveryOptions>>>>;
  /** How many of each cart item can be bought now (by cart key), after a stock refusal. */
  readonly readStockLeft: () => Promise<Readonly<Record<string, number>> | null>;
  /** The references the API gave a placed order (`GET orders/:id`). */
  readonly readOrderReferences: (orderId: string) => Promise<ApiResult<OrderReferences>>;
}

/**
 * The references of a placed order, from the API; read once more after a failure. Null when they
 * cannot be read: the money is already taken (or nothing was charged), so a failed read never
 * turns the answer into a failure; the page says the number shows in the buyer's orders.
 */
async function referencesOf(orderId: string, deps: LivePayDeps): Promise<OrderReferences | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const read = await deps.readOrderReferences(orderId).catch((): null => null);
    if (read?.kind === 'ok') return read.value;
  }
  return null;
}

const MAX_NOTE = 200;

/** The order fields of the request; null for an address the API cannot take (not saved). */
export function orderBody(
  request: Pick<PayRequest, 'address' | 'delivery' | 'discountCode'>,
  notes: Readonly<Record<string, string>>,
): OrderRequestBody | null {
  if (request.address.kind !== 'saved') return null;
  const deliveryMethods: Record<string, OrderRequestBody['deliveryMethods'][string]> = {};
  for (const [sellerId, choice] of Object.entries(request.delivery)) {
    deliveryMethods[sellerId] = {
      method: choice.method,
      ...(choice.quoteId === null ? {} : { quoteId: choice.quoteId }),
      ...(choice.window === null
        ? {}
        : { windowStart: choice.window.start, windowEnd: choice.window.end }),
    };
  }
  const sellerNotes: Record<string, string> = {};
  for (const sellerId of Object.keys(request.delivery)) {
    const note = Object.hasOwn(notes, sellerId) ? notes[sellerId]?.trim() : undefined;
    // By characters, not UTF-16 units: an emoji is never cut in half.
    if (note) sellerNotes[sellerId] = Array.from(note).slice(0, MAX_NOTE).join('');
  }
  return {
    addressId: request.address.id,
    deliveryMethods,
    ...(Object.keys(sellerNotes).length > 0 ? { sellerNotes } : {}),
    ...(request.discountCode === null ? {} : { code: request.discountCode }),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const DIGITS = /^\d{1,15}$/u;
const CURRENCY = /^[A-Z]{3}$/u;

/** A money body of the API (`{ amount: "1999", currency }`), or null. */
export function apiMoney(value: unknown): Money | null {
  if (!isRecord(value)) return null;
  const { amount, currency } = value;
  if (typeof amount !== 'string' || !DIGITS.test(amount)) return null;
  if (typeof currency !== 'string' || !CURRENCY.test(currency)) return null;
  return { amount: Number(amount), currency };
}

/**
 * Pay through the API. Any refusal it does not know is `failed` (nothing was charged); a card Pay
 * whose outcome is not known is `checking`, never `failed` (BUG-041).
 */
export async function payLive(
  request: PayRequest,
  notes: Readonly<Record<string, string>>,
  deps: LivePayDeps,
): Promise<PayAnswer> {
  const order = orderBody(request, notes);
  if (order === null) return { kind: 'failed' };
  const credit = request.credit ?? null;
  // Only an order the credit pays in full goes without a card.
  if (request.confirmationToken === null && credit?.amount !== request.total.amount)
    return { kind: 'failed' };
  const paid = await deps.payByCard(order, request.confirmationToken, request.total, credit);
  if (paid.kind !== 'ok') return refused(paid, request, order.addressId, deps);
  const { orderId } = paid.value;
  const placed = async (): Promise<PayAnswer> => {
    const refs = await referencesOf(orderId, deps);
    return { kind: 'paid', reference: refs?.reference ?? null, parts: refs?.parts ?? {}, orderId };
  };
  if (paid.value.status === 'authorised') return placed();
  // The bank asks the buyer to confirm (3D Secure): Stripe's frame, then the signed event.
  const checked =
    paid.value.clientSecret === null
      ? 'failed'
      : await deps.handleNextAction(paid.value.clientSecret);
  return checked === 'ok' ? placed() : { kind: checked };
}

/**
 * What a refusal of Pay or checkout means for the page. Nothing was charged in any of them, except
 * `checking`: the outcome of a card payment is not known yet.
 */
async function refused(
  result: Exclude<ApiResult<unknown>, { kind: 'ok' }>,
  request: PayRequest,
  addressId: string,
  deps: LivePayDeps,
): Promise<PayAnswer> {
  if (result.kind === 'signed-out') return { kind: 'signed-out' };
  if (result.kind === 'throttled')
    return { kind: 'throttled', retryAfterSeconds: result.retryAfterSeconds ?? null };
  if (result.kind !== 'invalid') return { kind: 'failed' };
  switch (result.code) {
    // Not a refusal: the card may have been charged (BUG-041). Never "nothing was charged".
    case PAYMENT_OUTCOME_UNKNOWN:
      return { kind: 'checking', retryAfterSeconds: null };
    case 'ordering.payment-in-progress': {
      const wait = result.details.retryAfterSeconds;
      return {
        kind: 'checking',
        retryAfterSeconds:
          typeof wait === 'number' && Number.isSafeInteger(wait) && wait > 0 ? wait : null,
      };
    }
    // A unit of the cart was already paid for in an order of the buyer (Pay again after a
    // refresh, before the cart was cleared): nothing was charged now. Never shown as a payment of
    // this attempt, since other lines of the cart may be new (Ali, Hassan M2).
    case 'ordering.already-ordered': {
      const orderId = result.details.orderId;
      if (typeof orderId !== 'string' || !UUID.test(orderId)) return { kind: 'failed' };
      const refs = await referencesOf(orderId, deps);
      return { kind: 'already-ordered', reference: refs?.reference ?? null, orderId };
    }
    case 'ordering.card-declined':
    case 'ordering.card-not-accepted':
      return { kind: 'declined' };
    case 'ordering.delivery-quote-changed':
      return quoteChanged(result.details, request, addressId, deps);
    case 'ordering.price-changed': {
      const now = apiMoney(result.details.total);
      return now === null ? { kind: 'failed' } : { kind: 'total-changed', was: request.total, now };
    }
    case 'ordering.credit-changed': {
      const now = isRecord(result.details.credit) ? apiMoney(result.details.credit.usable) : null;
      return { kind: 'credit-changed', now: now !== null && now.amount > 0 ? now : null };
    }
    case 'ordering.credit-locked': {
      const { until } = result.details;
      return {
        kind: 'credit-locked',
        until: typeof until === 'string' && isInstant(until) ? until : null,
      };
    }
    case 'ordering.credit-confirmation-required':
      return { kind: 'confirm-credit' };
    case 'ordering.stock-insufficient':
      return stockChanged(result.details, request, deps);
    // What Pay again cannot fix: the page says where to look.
    case 'ordering.discount-code-not-applied':
      return { kind: 'refused', reason: 'discount' };
    case 'ordering.address-not-found':
    case 'ordering.outside-delivery-area':
      return { kind: 'refused', reason: 'address' };
    case 'ordering.delivery-method-unavailable':
    case 'ordering.pickup-unavailable':
      return { kind: 'refused', reason: 'delivery' };
    case 'ordering.cart-not-ready':
    case 'ordering.cart-empty':
    case 'ordering.cart-not-purchasable':
      return { kind: 'refused', reason: 'cart' };
    default:
      return { kind: 'failed' };
  }
}

async function quoteChanged(
  details: Readonly<Record<string, unknown>>,
  request: PayRequest,
  addressId: string,
  deps: LivePayDeps,
): Promise<PayAnswer> {
  const quotes = Array.isArray(details.quotes) ? details.quotes : [];
  const changes = quotes.flatMap((quote: unknown) => {
    if (!isRecord(quote) || typeof quote.sellerId !== 'string') return [];
    const choice = Object.hasOwn(request.delivery, quote.sellerId)
      ? request.delivery[quote.sellerId]
      : undefined;
    const now = apiMoney(quote.total);
    return choice && now ? [{ sellerId: quote.sellerId, was: choice.total, now }] : [];
  });
  const options = await deps.readDeliveryOptions(addressId);
  if (changes.length === 0 || options.kind !== 'ok') return { kind: 'failed' };
  return { kind: 'price-changed', changes, options: options.value };
}

/** The stock refusals that leave none to buy (inventory's InsufficientReason). */
const GONE: ReadonlySet<unknown> = new Set(['out', 'retired']);

/**
 * A low-stock item whose unpaid holds of other buyers already reach the Market's share
 * (inventory's anti-hoarding cap); it may free up within minutes.
 */
const HELD = 'held';

/** This buyer abandoned holds of the item too often lately (inventory's 24-hour cool-down). */
const COOLING_DOWN = 'cooling-down';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

async function stockChanged(
  details: Readonly<Record<string, unknown>>,
  request: PayRequest,
  deps: LivePayDeps,
): Promise<PayAnswer> {
  const lines = Array.isArray(details.lines) ? details.lines : [];
  const refusedLines = lines.flatMap((line: unknown) =>
    isRecord(line) &&
    typeof line.offerId === 'string' &&
    typeof line.variantId === 'string' &&
    UUID.test(line.offerId) &&
    UUID.test(line.variantId)
      ? [
          {
            key: `${line.offerId}:${line.variantId}`,
            gone: GONE.has(line.reason),
            held: line.reason === HELD,
            coolingDown: line.reason === COOLING_DOWN,
          },
        ]
      : [],
  );
  const left = await deps.readStockLeft();
  const changes = refusedLines.flatMap(({ key, gone, held, coolingDown }) => {
    // Held by other buyers' unpaid holds, or this buyer is cooling down: the stock is still there,
    // so no count is shown.
    if (held || coolingDown) return [];
    const was = Object.hasOwn(request.lines, key) ? request.lines[key] : undefined;
    if (was === undefined) return [];
    // Sold out or retired: none. Otherwise the fresh cart's count, when it gives one below the
    // quantity; a count that is not known is never shown as "sold out".
    const known = left !== null && Object.hasOwn(left, key) ? left[key] : undefined;
    const now = gone ? 0 : known;
    return now !== undefined && now < was ? [{ itemId: key, was, now }] : [];
  });
  if (changes.length > 0) return { kind: 'stock-changed', changes };
  if (refusedLines.length === 0) return { kind: 'failed' };
  if (refusedLines.every((line) => line.held)) return { kind: 'refused', reason: 'in-demand' };
  if (refusedLines.every((line) => line.coolingDown))
    return { kind: 'refused', reason: 'cool-down' };
  return { kind: 'refused', reason: 'stock' };
}
