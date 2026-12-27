import { HttpException, type Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';

// The parts of a tax route that every route shares: the error format
// `{ statusCode, code, details? }`, the closed JSON body and the status of each refusal.

export const TAX_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'tax.rate-version-not-found': 404,
  'conflict.stale': 409,
  'tax.rate-version-state': 409,
  'tax.rate-version-started': 409,
  'tax.rate-version-start-passed': 409,
  'tax.rate-version-start-taken': 409,
  'tax.rate-version-too-many-drafts': 409,
  'tax.second-admin-required': 409,
  'tax.second-admin-waiting': 409,
  'tax.second-admin-no-step': 409,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'tax.unavailable': 503,
  'tax.adviser-answer-not-found': 404,
  'tax.adviser-letter-not-found': 404,
  'tax.adviser-answer-state': 409,
  'tax.adviser-answer-prepared': 409,
  'tax.own-registration-not-found': 404,
  'tax.own-registration-state': 409,
  'tax.own-registration-prepared': 409,
  'file.unsupported-type': 415,
  'file.too-large': 413,
  'file.too-many-pixels': 422,
  'file.unreadable': 422,
  'file.password-protected': 422,
  'file.infected': 422,
  'file.busy': 503,
  'file.scan-unavailable': 503,
});

export function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

/** The JSON-only check and the closed object of a body: no key outside `allowed`, no array, no scalar. */
export function closedBody(
  request: Request,
  body: unknown,
  allowed: readonly string[],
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

/** Turns a use case's refusal into the HTTP error; an unmapped code is a 500 and is logged. */
export function refusal(
  error: { readonly code: string } & Record<string, unknown>,
  context: CallContext,
  logger: Logger,
): HttpException {
  const status =
    TAX_STATUS[error.code] ?? ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
  if (status === undefined) {
    logger.error({
      msg: 'tax.unmapped-refusal',
      code: error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return fail(500, 'internal');
  }
  if (error.fields !== undefined) return fail(status, error.code, { fields: error.fields });
  if (error.actionKey !== undefined)
    return fail(status, error.code, { actionKey: error.actionKey });
  return fail(status, error.code);
}

/** The JSON of a body the app keeps as raw bytes (an upload's route); undefined when it is none. */
export function jsonOf(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

/** Base64 text to bytes; null when it is not exactly that. */
export function bytesOf(file: unknown): Buffer | null {
  // No pattern over the whole text: a match over megabytes can run out of the engine's stack.
  if (typeof file !== 'string' || file.length === 0) return null;
  const bytes = Buffer.from(file, 'base64');
  return bytes.toString('base64') === file ? bytes : null;
}
