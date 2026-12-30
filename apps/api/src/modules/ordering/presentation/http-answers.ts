import { HttpException, type Logger } from '@nestjs/common';
import type { CallContext, Money } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import type { CouponOffer } from '../../promotions';
import type {
  CheckoutCredit,
  CodeAnswer,
} from '../application/use-cases/checkout-summary.use-case';

// The parts of an ordering route that every route shares: the error format
// `{ statusCode, code, details? }`, the closed JSON body, the status of each refusal and the
// wire shape of money and orders.

/** The HTTP status of each refusal of the ordering routes. */
export const ORDERING_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'ordering.order-not-found': 404,
  'ordering.address-not-found': 422,
  'ordering.outside-delivery-area': 422,
  'ordering.cart-empty': 422,
  'ordering.delivery-method-unavailable': 422,
  'ordering.pickup-unavailable': 422,
  'ordering.cart-not-purchasable': 422,
  'ordering.stock-insufficient': 409,
  'ordering.cart-not-ready': 409,
  'ordering.delivery-quote-changed': 409,
  'ordering.price-changed': 409,
  'ordering.credit-changed': 409,
  'ordering.credit-locked': 409,
  'ordering.credit-confirmation-required': 409,
  'ordering.discount-code-not-applied': 422,
  'ordering.card-not-accepted': 422,
  'ordering.card-declined': 402,
  'ordering.payment-in-progress': 409,
  'ordering.already-ordered': 409,
  'conflict.retry': 409,
  'request.throttled': 429,
  'ordering.check-unavailable': 503,
  'ordering.carrier-unavailable': 503,
  'ordering.search-unavailable': 503,
  'ordering.seller-order-not-found': 404,
  'ordering.fulfilment-conflict': 409,
  'ordering.carrier-delivery-active': 409,
  'ordering.carrier-try-open': 409,
  'ordering.seller-order-refunded': 409,
  'ordering.seller-order-not-accepted': 409,
  'ordering.seller-order-accepted': 409,
  'ordering.seller-order-cancelled': 409,
  'ordering.cancel-too-late': 409,
  'ordering.cancel-nothing-left': 409,
  'ordering.customer-erased': 409,
  'ordering.pickup-code-invalid': 422,
  'ordering.pickup-code-locked': 423,
  'ordering.payment-unavailable': 503,
  'ordering.refund-disabled': 409,
  'ordering.refund-not-allowed': 409,
  'ordering.refund-in-progress': 409,
  'ordering.refund-tax-unknown': 422,
  'ordering.refund-exceeds': 422,
  'ordering.refund-rejected': 422,
  'ordering.refund-tax-unavailable': 503,
  'ordering.refund-limit-reached': 409,
  'ordering.refund-limit-unset': 409,
  'ordering.refund-limit-not-found': 404,
  'ordering.document-not-available': 409,
  'ordering.counter-screen-off': 409,
  'batch.too-large': 413,
  'saved-filter.not-found': 404,
  'saved-filter.name-taken': 409,
  'saved-filter.limit-reached': 409,
  'saved-filter.shared-limit-reached': 409,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'access.unavailable': 503,
});

export function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

/** The JSON-only check and the closed object of a body: no key outside `allowed`, no array, no scalar. */
export function closedBody(
  request: Request,
  body: unknown,
  allowed: readonly string[] = [],
): HttpException | null {
  if (request.is('application/json') !== 'application/json') {
    return fail(415, 'request.body-unsupported');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return fail(400, 'validation.failed', { fields: [{ path: '', code: 'type' }] });
  }
  const unknown = Object.keys(body)
    .filter((key) => !allowed.includes(key))
    .sort()
    .slice(0, 10)
    .map((key) => ({
      path: Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�'),
      code: 'unknown-field',
    }));
  return unknown.length > 0 ? fail(400, 'validation.failed', { fields: unknown }) : null;
}

export const moneyBody = (value: Money) => ({
  amount: value.amount.toString(),
  currency: value.currency,
});

/** One of the customer's coupons in the checkout summary. */
export const couponOfferBody = ({ reward, outcome, ...offer }: CouponOffer) => ({
  use: offer.use,
  code: offer.code,
  reward:
    reward.kind === 'percent'
      ? { kind: reward.kind, bps: reward.bps, amount: null }
      : {
          kind: reward.kind,
          bps: null,
          amount: reward.kind === 'fixed' ? moneyBody(reward.amount) : null,
        },
  cap: offer.cap === null ? null : moneyBody(offer.cap),
  endsAt: offer.endsAt?.toString() ?? null,
  timeZone: offer.timeZone,
  limitedItems: offer.limitedItems,
  saving: outcome.usable ? moneyBody(outcome.saving) : null,
  reason: outcome.usable ? null : outcome.reason,
  remaining: outcome.usable || outcome.remaining === null ? null : moneyBody(outcome.remaining),
});

const DETAILS = [
  'fields',
  'lineIndexes',
  'lines',
  'sellers',
  'methodSellerIds',
  'quotes',
  'attemptsLeft',
  'total',
  'limit',
  'max',
  'matching',
  'actionKey',
  'orderId',
  'reason',
  'remaining',
  'credit',
  'until',
  'openTry',
] as const;

/** The sellers of `ordering.cart-not-ready`: the public minimum leaves as a money body. */
const sellersBody = (sellers: unknown) =>
  (sellers as readonly { sellerId: string; reason: string; minimum: Money | null }[]).map(
    (seller) => ({
      sellerId: seller.sellerId,
      reason: seller.reason,
      minimum: seller.minimum === null ? null : moneyBody(seller.minimum),
    }),
  );

/** The quotes of `ordering.delivery-quote-changed`: the new total leaves as a money body. */
const quotesBody = (quotes: unknown) =>
  (
    quotes as readonly { sellerId: string; quoteId: string; total: Money; validUntil: string }[]
  ).map((quote) => ({
    sellerId: quote.sellerId,
    quoteId: quote.quoteId,
    total: moneyBody(quote.total),
    validUntil: quote.validUntil,
  }));

/** Turns a use case's refusal into the HTTP error; an unmapped code is a 500 and is logged. */
export function refusal(
  error: { readonly code: string } & Record<string, unknown>,
  context: CallContext,
  logger: Logger,
): HttpException {
  const status =
    ORDERING_STATUS[error.code] ??
    ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
  if (status === undefined) {
    logger.error({
      msg: 'ordering.unmapped-refusal',
      code: error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return fail(500, 'internal');
  }
  const details = Object.fromEntries(
    DETAILS.filter((key) => error[key] !== undefined).map((key) => [
      key,
      key === 'sellers'
        ? sellersBody(error[key])
        : key === 'quotes'
          ? quotesBody(error[key])
          : key === 'total' || (key === 'remaining' && error[key] !== null)
            ? moneyBody(error[key] as Money)
            : key === 'credit' && error[key] !== null
              ? creditBody(error[key] as CheckoutCredit)
              : key === 'until'
                ? String(error[key])
                : error[key],
    ]),
  );
  return Object.keys(details).length === 0
    ? fail(status, error.code)
    : fail(status, error.code, details);
}

/** The store credit a checkout could use. */
export const creditBody = (credit: CheckoutCredit) => ({
  available: moneyBody(credit.available),
  usable: moneyBody(credit.usable),
  held: moneyBody(credit.held),
});

/** What became of the typed code: every key always there, null where it says nothing. */
export const codeAnswerBody = (answer: CodeAnswer) => ({
  status: answer.status,
  reason: answer.status === 'refused' ? answer.reason : null,
  remaining: 'remaining' in answer && answer.remaining ? moneyBody(answer.remaining) : null,
  retryAfterSeconds: 'retryAfterSeconds' in answer ? answer.retryAfterSeconds : null,
});
