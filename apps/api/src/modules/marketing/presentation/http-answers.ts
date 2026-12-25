import { HttpException, type Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { writeChunks, type ExportFile } from '../../../platform/list-export';

// What every marketing route shares: the error format `{ statusCode, code, details? }`, the closed
// JSON body, the status of each refusal, `Cache-Control: no-store` and a log line of codes only. A
// refusal or a log line never carries a campaign's name.

export const MARKETING_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'marketing.not-found': 404,
  'marketing.changed': 409,
  'marketing.invalid-state': 409,
  'marketing.referral-code-not-found': 404,
  'marketing.referral-not-eligible': 409,
  'marketing.referrals-closed': 409,
  'marketing.promotion-taken': 409,
  'marketing.link-taken': 409,
  'marketing.partner-taken': 409,
  'marketing.in-use': 409,
  'marketing.promotions-off': 409,
  'marketing.email-not-ready': 409,
  'marketing.second-person-needed': 409,
  'marketing.too-many-samples': 429,
  'marketing.sample-no-address': 409,
  'marketing.sample-not-sent': 503,
  'batch.too-large': 413,
  'access.unavailable': 503,
  'marketing.unavailable': 503,
  'marketing.promotions-unavailable': 503,
  'marketing.content-unavailable': 503,
});

const ERROR = { type: Object };

/** The OpenAPI texts of the answers all routes share. */
export const DOCS = {
  csrf: { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' },
  invalid: { ...ERROR, description: 'validation.failed (details.fields)' },
  unauthenticated: { ...ERROR, description: 'access.unauthenticated or session.invalid' },
  denied: { ...ERROR, description: 'access.denied: the key is missing, or an acting-as session' },
  notFound: { ...ERROR, description: 'marketing.not-found' },
  unavailable: { ...ERROR, description: 'marketing.unavailable: the Market configures none' },
};

function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

/** The body of an unsafe route: JSON only, a closed object of the `allowed` keys. */
export function bodyOf(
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
  refuseUnknown(body, allowed);
  return body as Record<string, unknown>;
}

/** Query parameters nobody declared are refused, so a typo is not silently ignored. */
export function refuseUnknown(record: object, allowed: readonly string[]): void {
  const fields = Object.keys(record)
    .filter((key) => !allowed.includes(key))
    .sort()
    .slice(0, 10)
    .map((key) => ({
      path: Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�'),
      code: 'unknown-field',
    }));
  if (fields.length > 0) throw fail(400, 'validation.failed', { fields });
}

/** The `expectedVersion` a DELETE carries in its query, its only parameter; null when unreadable. */
export function versionIn(request: Request): number | null {
  refuseUnknown(request.query, ['expectedVersion']);
  const { expectedVersion: raw } = request.query;
  return typeof raw === 'string' && /^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : null;
}

export function noStore(response: Response): void {
  response.setHeader('Cache-Control', 'no-store');
}

/** Sends an export as an attachment. */
export async function sendFile(
  logger: Logger,
  msg: string,
  context: CallContext,
  response: Response,
  file: ExportFile,
): Promise<void> {
  response.status(200);
  response.setHeader('Content-Type', file.contentType);
  response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    await writeChunks(response, file.chunks);
  } catch {
    // The status line is gone: end the connection, so the client sees a failed download.
    logger.warn({
      msg,
      code: 'stream-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    response.destroy();
  }
}

/** Logs the outcome and answers the value, or throws the refusal as its HTTP error. */
export function settle<T>(
  logger: Logger,
  msg: string,
  context: CallContext,
  result: Result<T, { readonly code: string } & Record<string, unknown>>,
): T {
  const line = { marketId: context.market.marketId, correlationId: context.correlationId };
  logger.log({ msg, outcome: result.ok ? 'ok' : result.error.code, ...line });
  if (result.ok) return result.value;
  const { error } = result;
  const status =
    MARKETING_STATUS[error.code] ??
    ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
  if (status === undefined) {
    logger.error({ msg: 'marketing.unmapped-refusal', code: error.code, ...line });
    throw fail(500, 'internal');
  }
  if (error.fields !== undefined) throw fail(status, error.code, { fields: error.fields });
  if (error.reasons !== undefined) throw fail(status, error.code, { reasons: error.reasons });
  if (typeof error.actionKey === 'string') {
    throw fail(status, error.code, { actionKey: error.actionKey });
  }
  if (typeof error.max === 'number') {
    const total = typeof error.total === 'number' ? { total: error.total } : {};
    throw fail(status, error.code, { max: error.max, ...total });
  }
  throw fail(status, error.code);
}
