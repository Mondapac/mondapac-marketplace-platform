import { HttpException, type Logger } from '@nestjs/common';
import { Temporal, type CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { lastChangedBody, type LastChanged } from '../../../platform/audit/change-trail';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';

// The parts of a notifications route that every route shares: the error format
// `{ statusCode, code, details? }`, the closed JSON body and the status of each refusal.

export const NOTIFICATIONS_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'batch.too-large': 413,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'notifications.automatic-mail-not-found': 404,
  'notifications.conflict': 409,
  'notifications.mail-text-default-changed': 409,
  'notifications.mail-text-editing-off': 409,
  'notifications.mail-text-limit': 429,
  'notifications.mail-delivery-limit': 429,
  'notifications.mail-blocks-unavailable': 503,
  'notifications.mail-event-invalid': 403,
  'notifications.mail-event-unavailable': 503,
  'notifications.mail-text-no-draft': 409,
  'notifications.mail-text-not-a-small-fix': 409,
  'notifications.mail-text-not-editable': 409,
  'notifications.mail-text-not-found': 404,
  'notifications.mail-text-not-ready': 409,
  'notifications.mail-text-problems': 422,
  'notifications.mail-text-test-no-address': 409,
  'notifications.mail-text-translations-unknown': 503,
  'notifications.mail-text-unchanged': 409,
  'notifications.notice-not-found': 404,
  'notifications.push-device-limit': 409,
  'notifications.push-device-not-found': 404,
  'notifications.push-unavailable': 503,
  'notifications.support-unavailable': 503,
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

/** Turns a use case's refusal into the HTTP error; an unmapped code is a 500 and is logged. */
export function refusal(
  error: { readonly code: string } & Record<string, unknown>,
  context: CallContext,
  logger: Logger,
): HttpException {
  const status =
    NOTIFICATIONS_STATUS[error.code] ??
    ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
  if (status === undefined) {
    logger.error({
      msg: 'notifications.unmapped-refusal',
      code: error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return fail(500, 'internal');
  }
  if (error.fields !== undefined) return fail(status, error.code, { fields: error.fields });
  // What is wrong with an email's text, part by part; and when a counted action is possible again.
  if (error.problems !== undefined) return fail(status, error.code, { problems: error.problems });
  if (error.retryAt instanceof Temporal.Instant) {
    return fail(status, error.code, { retryAt: error.retryAt.toString() });
  }
  if (typeof error.max === 'number') {
    return fail(status, error.code, {
      max: error.max,
      ...(error.total === undefined ? {} : { total: error.total }),
    });
  }
  // The panel asks for the two-step code of this action and sends the request again.
  if (typeof error.actionKey === 'string') {
    return fail(status, error.code, { actionKey: error.actionKey });
  }
  // A conflict names who saved first and when (the winning save), or null when it cannot say.
  if (error.lastChanged !== undefined) {
    return fail(status, error.code, {
      lastChanged: lastChangedBody(error.lastChanged as LastChanged | null),
    });
  }
  return fail(status, error.code);
}
