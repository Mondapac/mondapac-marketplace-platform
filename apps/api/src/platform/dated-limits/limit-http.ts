import { HttpException, type Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { ACCESS_DENIED_STATUS } from '../authz/access-denied';
import type { LimitFailure } from './limit-flow';

// What the limit routes of every module share: the closed JSON body, the status of each refusal and
// the log line of an answer.

/** The HTTP status of each refusal of a limit, for the status map of a module too. */
export const LIMIT_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'limit.not-found': 404,
  'conflict.stale': 409,
  'limit.pending': 409,
  'limit.started': 409,
  'limit.second-admin-required': 409,
  'limit.second-admin-waiting': 409,
  'limit.second-admin-missing': 409,
});

const STATUS_OF_NO_ACCESS: Readonly<Record<string, number>> = ACCESS_DENIED_STATUS;

const fail = (status: number, code: string, details?: object) =>
  new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);

/** The body as an object with no key outside `allowed`; throws the refusal. */
export function limitBodyOf(
  request: Request,
  body: unknown,
  allowed: readonly string[],
): Record<string, unknown> {
  if (request.is('application/json') !== 'application/json') {
    throw fail(415, 'request.body-unsupported');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw fail(400, 'validation.failed', { fields: [{ path: '', code: 'type' }] });
  }
  if (Object.keys(body).some((key) => !allowed.includes(key))) {
    // The name of an unknown key is the caller's text and is not repeated.
    throw fail(400, 'validation.failed', { fields: [{ path: '', code: 'unknown-field' }] });
  }
  return body as Record<string, unknown>;
}

/** Logs the outcome by its code and answers the value, or throws the refusal. */
export function limitAnswerOf<T>(
  logger: Logger,
  msg: string,
  { market, correlationId }: CallContext,
  result: Result<T, LimitFailure | { readonly code: string }>,
): T {
  const line = { msg, marketId: market.marketId, correlationId };
  logger.log({ ...line, outcome: result.ok ? 'ok' : result.error.code });
  if (result.ok) return result.value;
  const { code } = result.error;
  const status = LIMIT_STATUS[code] ?? STATUS_OF_NO_ACCESS[code];
  if (status === undefined) {
    logger.error({ ...line, msg: 'limits.unmapped-refusal', code });
    throw fail(500, 'internal');
  }
  const { fields, actionKey } = result.error as {
    readonly fields?: unknown;
    readonly actionKey?: unknown;
  };
  if (fields !== undefined) throw fail(status, code, { fields });
  throw fail(status, code, actionKey === undefined ? undefined : { actionKey });
}
