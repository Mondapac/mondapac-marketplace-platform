import { HttpException, type Logger } from '@nestjs/common';
import type { CallContext, Money } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { conflictDetails } from '../../../platform/audit/change-trail';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';

// The parts of a shipping route that every route shares: the error format
// `{ statusCode, code, details? }`, the closed JSON body and the status of each refusal.

export const SHIPPING_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'shipping.seller-not-found': 404,
  'shipping.fleet-model-not-found': 404,
  'shipping.fleet-model-name-taken': 409,
  'shipping.fleet-model-conflict': 409,
  // Another proposal of the same subject waits for approval (Admin Inbox › System requests).
  'system-requests.already-pending': 409,
  'shipping.fleet-selection-conflict': 409,
  'shipping.delivery-settings-conflict': 409,
  'shipping.unavailable': 503,
  'shipping.address-search-off': 404,
  'shipping.address-search-throttled': 429,
  'shipping.address-search-unavailable': 503,
  'batch.too-large': 413,
  'shipping.courier-invoice-not-found': 404,
  'shipping.courier-invoice-line-not-found': 404,
  'shipping.courier-invoice-number-taken': 409,
  'shipping.courier-invoice-confirmed': 409,
  'shipping.courier-invoice-not-confirmed': 409,
  'shipping.courier-invoice-voided': 409,
  'shipping.courier-invoice-conflict': 409,
  'shipping.courier-invoice-undecided': 409,
  'shipping.courier-invoice-total-mismatch': 409,
  'shipping.courier-invoice-charge-taken': 409,
  'shipping.courier-invoice-gst-known': 409,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'shipping.courier-invoice-no-lines': 422,
  'shipping.courier-invoice-rows-invalid': 422,
  'shipping.courier-invoice-header-missing': 422,
  'shipping.courier-invoice-kind-column-unsuitable': 422,
  // The refusals of an invoice file (the shared import reader; the same statuses as the catalog's).
  'file.empty': 422,
  'file.too-large': 413,
  'file.unpacked-too-large': 413,
  'file.unsupported-type': 415,
  'file.unreadable': 422,
  'file.too-many-columns': 422,
  'file.cell-too-long': 422,
  'file.too-many-rows': 422,
  'file.formula-cell': 422,
  'file.no-rows': 422,
  'file.too-complex': 422,
  'file.sheet-not-found': 422,
  'file.busy': 503,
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

/**
 * Whether a use case answered a proposal: an object holding only a non-null `request` (an action
 * that waits for another admin's approval; nothing changed). Read from the answer's shape, as the
 * presentation layer imports only use cases.
 */
export function isProposalAnswer(
  value: unknown,
): value is { readonly request: { readonly id: string; readonly number: number } } {
  if (typeof value !== 'object' || value === null) return false;
  const keys = Object.keys(value);
  const request = (value as { request?: unknown }).request;
  return (
    keys.length === 1 && keys[0] === 'request' && typeof request === 'object' && request !== null
  );
}

/** Turns a use case's refusal into the HTTP error; an unmapped code is a 500 and is logged. */
export function refusal(
  error: { readonly code: string } & Record<string, unknown>,
  context: CallContext,
  logger: Logger,
): HttpException {
  const status =
    SHIPPING_STATUS[error.code] ??
    ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
  if (status === undefined) {
    logger.error({
      msg: 'shipping.unmapped-refusal',
      code: error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return fail(500, 'internal');
  }
  if (error.code.startsWith('file.')) {
    // Numbers and codes of the refusal, never a cell.
    const details: Record<string, unknown> = {};
    for (const name of ['maxBytes', 'rows', 'max', 'detected', 'rowNumber', 'retryAfterSeconds']) {
      if (error[name] !== undefined) details[name] = error[name];
    }
    return fail(status, error.code, Object.keys(details).length > 0 ? details : undefined);
  }
  // The refused rows of an invoice file: their numbers and codes, never a value.
  if (Array.isArray(error.rows)) {
    return fail(status, error.code, { rows: error.rows, rowCount: error.rowCount });
  }
  if (error.code === 'batch.too-large') {
    const { max, total } = error;
    return fail(status, error.code, { max, ...(total === undefined ? {} : { total }) });
  }
  if (typeof error.actionKey === 'string') {
    return fail(status, error.code, { actionKey: error.actionKey });
  }
  if (typeof error.retryAfterSeconds === 'number') {
    return fail(status, error.code, { retryAfterSeconds: error.retryAfterSeconds });
  }
  if (typeof error.undecidedCount === 'number') {
    return fail(status, error.code, { undecidedCount: error.undecidedCount });
  }
  if (error.fields !== undefined) return fail(status, error.code, { fields: error.fields });
  if (typeof error.currency === 'string')
    return fail(status, error.code, { currency: error.currency });
  if (typeof error.pendingNumber === 'number') {
    return fail(status, error.code, { pendingNumber: error.pendingNumber });
  }
  const conflict = conflictDetails(error);
  if (conflict !== undefined) return fail(status, error.code, conflict);
  return fail(status, error.code);
}
