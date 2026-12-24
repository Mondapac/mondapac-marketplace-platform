import { HttpException, type Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';

// The parts of a memberships route that every route shares: the error format
// `{ statusCode, code, details? }`, the closed JSON body and the status of each refusal.

export const MEMBERSHIPS_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'memberships.not-found': 404,
  'memberships.club-closed': 404,
  'memberships.conflict': 409,
  'memberships.override-open': 409,
  'memberships.override-ended': 409,
  'memberships.grant-limit': 409,
  'memberships.move-undone': 409,
  'batch.too-large': 413,
  'memberships.plan-conflicts': 409,
  'memberships.schedule-open': 409,
  'memberships.unavailable': 503,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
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

/** The query of a GET is a closed set too: a name outside `allowed` is a 400 naming it. */
export function closedQuery(query: object, allowed: readonly string[]): HttpException | null {
  const unknown = Object.keys(query)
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
    MEMBERSHIPS_STATUS[error.code] ??
    ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
  if (status === undefined) {
    logger.error({
      msg: 'memberships.unmapped-refusal',
      code: error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return fail(500, 'internal');
  }
  if (error.fields !== undefined) return fail(status, error.code, { fields: error.fields });
  if (error.conflicts !== undefined)
    return fail(status, error.code, { conflicts: error.conflicts });
  if (typeof error.actionKey === 'string') {
    return fail(status, error.code, { actionKey: error.actionKey });
  }
  const numbers = Object.entries(error).filter(([, value]) => typeof value === 'number');
  return fail(status, error.code, numbers.length > 0 ? Object.fromEntries(numbers) : undefined);
}
