import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** The most rows of one page, and the most ids or references one call names. */
export const MAX_MONEY_CHECK_ROWS = 500;

/** What ordering's books say of one order's card payment. Ids, states and money only. */
export interface CardPaymentFact {
  readonly orderId: string;
  /** pi_...; null when the order never kept one. */
  readonly paymentIntentId: string | null;
  readonly paymentState: 'none' | 'authorised' | 'captured' | 'voided';
  /** What the card pays: the order's total less its store credit. */
  readonly cardMinor: bigint;
  readonly currency: string;
}

/** What ordering's books say of the card part of one refund. */
export interface CardRefundFact {
  readonly refundId: string;
  readonly orderId: string;
  /** `succeeded` from the moment the card part is done, also while its store credit is still open. */
  readonly cardState: 'pending' | 'succeeded' | 'failed';
  /** What goes back to the card: the refund less the part given as store credit. */
  readonly cardMinor: bigint;
  readonly currency: string;
  /** re_...; null until Stripe made the refund. */
  readonly stripeRefundId: string | null;
}

export interface MoneyCheckCursor {
  readonly at: Temporal.Instant;
  readonly id: string;
}

export interface MoneyCheckDayRequest {
  readonly window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant };
  readonly after: MoneyCheckCursor | null;
}

export interface CardPaymentsOfDayRequest extends MoneyCheckDayRequest {
  /**
   * `confirmed`: orders confirmed in the window. `unconfirmed`: orders placed in it whose money was
   * taken although they are not confirmed.
   */
  readonly group: 'confirmed' | 'unconfirmed';
}

export interface MoneyCheckPage<T> {
  readonly items: readonly T[];
  /** Pass it as `after` for the next page; null on the last page. */
  readonly next: MoneyCheckCursor | null;
}

/** By our ids, by Stripe's, or both; a row that both name is answered once. */
export interface MoneyCheckNamedRequest {
  readonly ids: readonly string[];
  readonly providerRefs: readonly string[];
}

export type MoneyCheckFailure = AccessDenied | { readonly code: 'validation.failed' };

/**
 * What payments compares with Stripe every night (accounting 1.3). Its own facade, for payments
 * only: rule `system` on each method, the caller's Market only, not exposed over HTTP. An unknown id,
 * or another Market's, is left out. A payment or refund that touched no card is never answered by
 * the day.
 */
export interface OrderingMoneyCheckFacade {
  cardPaymentsOfDay(
    context: CallContext,
    request: CardPaymentsOfDayRequest,
  ): Promise<Result<MoneyCheckPage<CardPaymentFact>, MoneyCheckFailure>>;

  cardPayments(
    context: CallContext,
    request: MoneyCheckNamedRequest,
  ): Promise<Result<readonly CardPaymentFact[], MoneyCheckFailure>>;

  /** The refunds that ended as succeeded in the window. */
  cardRefundsOfDay(
    context: CallContext,
    request: MoneyCheckDayRequest,
  ): Promise<Result<MoneyCheckPage<CardRefundFact>, MoneyCheckFailure>>;

  cardRefunds(
    context: CallContext,
    request: MoneyCheckNamedRequest,
  ): Promise<Result<readonly CardRefundFact[], MoneyCheckFailure>>;
}

export const ORDERING_MONEY_CHECK_FACADE = Symbol('ORDERING_MONEY_CHECK_FACADE');
