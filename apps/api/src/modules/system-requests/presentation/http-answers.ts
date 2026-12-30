import { HttpException, type Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';

// The parts of a system-requests route that every route shares: the error format
// `{ statusCode, code, details? }`, the closed JSON body and the status of each refusal.

export const SYSTEM_REQUESTS_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'batch.too-large': 413,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'system-requests.not-found': 404,
  'system-requests.decided': 409,
  'system-requests.own-request': 403,
  'system-requests.own-subject': 403,
  'system-requests.not-author': 403,
  'system-requests.not-reviewer': 403,
  'system-requests.changed-since': 409,
  'system-requests.subject-gone': 409,
  'system-requests.revert-unavailable': 503,
  'system-requests.revert-not-permitted': 403,
  'system-requests.change-starting': 409,
  'system-requests.other-change-waits': 409,
  'system-requests.not-low-risk': 409,
  'system-requests.one-by-one': 409,
  'system-requests.policy-conflict': 409,
});

export function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

/** The JSON-only check and the closed object of a body: no key outside `allowed`. */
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
    SYSTEM_REQUESTS_STATUS[error.code] ??
    ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
  if (status === undefined) {
    logger.error({
      msg: 'system-requests.unmapped-refusal',
      code: error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return fail(500, 'internal');
  }
  if (error.fields !== undefined) return fail(status, error.code, { fields: error.fields });
  // An export over the cap says the cap and, when it was counted, how many rows matched.
  if (typeof error.max === 'number') {
    return fail(status, error.code, {
      max: error.max,
      ...(typeof error.total === 'number' ? { total: error.total } : {}),
    });
  }
  if (typeof error.actionKey === 'string') {
    return fail(status, error.code, { actionKey: error.actionKey });
  }
  if (error.code === 'system-requests.changed-since') {
    return fail(status, error.code, { newerRequestId: error.newerRequestId ?? null });
  }
  return fail(status, error.code);
}
