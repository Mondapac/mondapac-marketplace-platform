import { HttpException, type Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';

// The parts of a commission-payouts route that every route shares: the error format
// `{ statusCode, code, details? }`, the closed JSON body and the status of each refusal.

export const COMMISSION_PAYOUTS_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'commission-payouts.seller-not-found': 404,
  'commission-payouts.rate-unavailable': 503,
  'commission-payouts.terms-unavailable': 503,
  'commission-payouts.version-conflict': 409,
  'commission-payouts.seller-order-not-found': 404,
  'commission-payouts.hold-not-found': 404,
  'commission-payouts.ledger-entry-not-found': 404,
  'commission-payouts.hold-already-released': 409,
  'commission-payouts.dispute-not-found': 404,
  'commission-payouts.dispute.not-decidable': 409,
  'commission-payouts.dispute.already-decided': 409,
  'commission-payouts.dispute.amount-out-of-range': 400,
  'commission-payouts.dispute.closed': 409,
  'commission-payouts.dispute.reminder-not-needed': 409,
  'commission-payouts.dispute.reminded-recently': 409,
  'commission-payouts.dispute.owner-not-allowed': 409,
  'commission-payouts.customer-erased': 409,
  'commission-payouts.unavailable': 503,
  'commission-payouts.held-money-row-not-found': 404,
  'commission-payouts.payout-not-found': 404,
  'commission-payouts.commission-invoice-not-found': 404,
  'commission-payouts.payout-order-not-found': 404,
  'commission-payouts.payout.not-awaiting-approval': 409,
  'commission-payouts.payout.amount-changed': 409,
  'commission-payouts.payout.above-limit-reason-required': 409,
  'commission-payouts.payout.above-limit-not-allowed': 403,
  'commission-payouts.payout.account-not-ready': 409,
  'commission-payouts.market-commission-not-found': 404,
  'commission-payouts.market-commission-pending': 409,
  'commission-payouts.market-commission-started': 409,
  'commission-payouts.seller-changes-pending': 409,
  'commission-payouts.category-not-found': 404,
  'commission-payouts.category-change-pending': 409,
  'commission-payouts.seller-setting-not-found': 404,
  'commission-payouts.seller-setting-pending': 409,
  'commission-payouts.seller-setting-started': 409,
  'commission-payouts.market-change-pending': 409,
  'commission-payouts.money-difference-not-found': 404,
  'commission-payouts.money-difference.not-open': 409,
  'commission-payouts.search-unavailable': 503,
  'batch.too-large': 413,
  'request.throttled': 429,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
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

/** A query `limit`: digits only, else a value the use case refuses. */
export const parseLimit = (value: unknown): number | undefined =>
  value === undefined
    ? undefined
    : typeof value === 'string' && /^[0-9]{1,6}$/.test(value)
      ? Number(value)
      : -1;

/** Turns a use case's refusal into the HTTP error; an unmapped code is a 500 and is logged. */
export function refusal(
  error: { readonly code: string } & Record<string, unknown>,
  context: CallContext,
  logger: Logger,
): HttpException {
  const status =
    COMMISSION_PAYOUTS_STATUS[error.code] ??
    ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
  if (status === undefined) {
    logger.error({
      msg: 'commission-payouts.unmapped-refusal',
      code: error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return fail(500, 'internal');
  }
  if (error.fields !== undefined) return fail(status, error.code, { fields: error.fields });
  // Whose waiting changes stand in the way, the first few by name.
  if (Array.isArray(error.sellers)) {
    return fail(status, error.code, { sellers: error.sellers, total: error.total });
  }
  // Which category's waiting change stands in the way.
  if (error.category !== undefined) return fail(status, error.code, { category: error.category });
  // An export over the cap says the cap and, when it was counted, how many rows matched.
  if (typeof error.max === 'number') {
    return fail(status, error.code, {
      max: error.max,
      ...(typeof error.total === 'number' ? { total: error.total } : {}),
    });
  }
  // A refused step-up says which action the panel must present a code for, and for which subject.
  if (typeof error.actionKey === 'string') {
    return fail(status, error.code, {
      actionKey: error.actionKey,
      ...(typeof error.subject === 'string' ? { subject: error.subject } : {}),
    });
  }
  if (typeof error.retryAfterSeconds === 'number') {
    return fail(status, error.code, { retryAfterSeconds: error.retryAfterSeconds });
  }
  return fail(status, error.code);
}

/**
 * Runs a use case for a route: refuses an unusable body first, writes one log line with the outcome's
 * code, never a value or a reason, and turns a refusal into its HTTP error.
 */
export async function answered<T, E extends { readonly code: string }>(
  logger: Logger,
  route: string,
  context: CallContext,
  unusable: HttpException | null,
  run: () => Promise<Result<T, E>>,
): Promise<T> {
  if (unusable !== null) throw unusable;
  const result = await run();
  logger.log({
    msg: `commission-payouts.${route}`,
    outcome: result.ok ? 'done' : result.error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  if (!result.ok) throw refusal(result.error, context, logger);
  return result.value;
}
