import { HttpException, type Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import type { MembersFailure } from '../application/use-cases/list-points-members.use-case';
import type { RedeemFailure } from '../application/use-cases/redeem-points.use-case';
import type { ProgramFailure } from '../application/use-cases/view-program.use-case';
import type { ShopPointsFailure } from '../application/use-cases/view-shop-points-price.use-case';

// The error format `{ statusCode, code, details? }` of the loyalty routes, their closed input and the
// status of each refusal. A log line holds codes only, never the name of the points.

type Failure = ProgramFailure | RedeemFailure | MembersFailure | ShopPointsFailure;

const STATUS: Readonly<
  Record<Exclude<Failure['code'], keyof typeof ACCESS_DENIED_STATUS>, number>
> = {
  'validation.failed': 400,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'loyalty.program-changed': 409,
  'loyalty.change-scheduled': 409,
  'loyalty.name-missing': 409,
  'loyalty.not-scheduled': 409,
  'loyalty.loss-notice-off': 409,
  'loyalty.unavailable': 503,
  'loyalty.disabled': 404,
  'loyalty.redemption-not-found': 404,
  'loyalty.redemption-stopped': 409,
  'loyalty.reward-not-available': 409,
  'loyalty.limit-reached': 409,
  'loyalty.not-enough-points': 409,
  'loyalty.too-many-redemptions': 429,
  'idempotency.key-reused': 409,
  'loyalty.member-not-found': 404,
  'loyalty.own-account': 409,
  'loyalty.correction-waiting': 409,
  'loyalty.correction-limit': 409,
  'loyalty.shop-points-closed': 409,
  'loyalty.shop-points-changed': 409,
  'batch.too-large': 413,
};

const fail = (status: number, code: string, details?: object): HttpException =>
  new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);

/** Keys nobody declared are refused, so a typo is not silently ignored. */
export function closed(record: object, allowed: readonly string[]): Record<string, unknown> {
  const fields = Object.keys(record)
    .filter((key) => !allowed.includes(key))
    .sort()
    .slice(0, 10)
    .map((key) => ({
      path: Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '\uFFFD'),
      code: 'unknown-field',
    }));
  if (fields.length > 0) throw fail(400, 'validation.failed', { fields });
  return record as Record<string, unknown>;
}

/** The body of an unsafe route: JSON only, a closed object of the `allowed` keys. */
export function closedBody(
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
  return closed(body, allowed);
}

/** Logs the outcome and answers the value, or throws the refusal as its HTTP error. */
export function settle<T>(
  logger: Logger,
  msg: string,
  { market, correlationId }: CallContext,
  result: Result<T, Failure>,
): T {
  const outcome = result.ok ? 'ok' : result.error.code;
  logger.log({ msg, outcome, marketId: market.marketId, correlationId });
  if (result.ok) return result.value;
  const { error } = result;
  const status = { ...ACCESS_DENIED_STATUS, ...STATUS }[error.code];
  if ('fields' in error) throw fail(status, error.code, { fields: error.fields });
  if ('actionKey' in error) throw fail(status, error.code, { actionKey: error.actionKey });
  if ('number' in error) throw fail(status, error.code, { number: error.number });
  if ('max' in error) {
    const { max, total } = error;
    throw fail(status, error.code, { max, ...(total === undefined ? {} : { total }) });
  }
  if ('limit' in error) throw fail(status, error.code, { limit: error.limit });
  throw fail(status, error.code);
}
