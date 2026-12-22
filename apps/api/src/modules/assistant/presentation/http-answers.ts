import { HttpException, type Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { conflictDetails } from '../../../platform/audit/change-trail';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';

// The parts of an assistant route that every route shares: the error format
// `{ statusCode, code, details? }`, the closed JSON body and the status of each refusal.

export const ASSISTANT_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'assistant.off': 403,
  'assistant.sign-in-required': 403,
  'assistant.conversation-not-found': 404,
  'assistant.message-not-found': 404,
  'assistant.conflict': 409,
  // Switching the assistant on needs a fresh two-step code (G4d3).
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'assistant.conversation-full': 409,
  // The seller assistant (phase 0): no AI in a Login-as-Seller session; the plan has none; the
  // team's month is used up.
  'access.acting-as-refused': 403,
  'assistant.not-in-plan': 403,
  'assistant.limit-reached': 429,
  'request.throttled': 429,
  'assistant.paused': 503,
  'assistant.preview-unavailable': 503,
  'assistant.unavailable': 503,
  // The seller assistant's change sets (phase 1): another user's set, a teammate's too, is not
  // found; the plan or the Market does not offer the kind.
  'assistant.change-set-not-found': 404,
  'assistant.feature-off': 403,
  // A bulk edit the seller confirms (phase 2): its search finds nothing, too much or nothing to
  // move; the seller's open sets are at the Market's limit; the engine's refusals of the rows.
  'assistant.bulk-edit-no-offers': 422,
  'assistant.bulk-edit-too-many-offers': 422,
  'assistant.bulk-edit-nothing-to-change': 422,
  'assistant.bulk-edit-offers-changed': 409,
  'assistant.change-set-limit': 409,
  'assistant.change-set-empty': 422,
  'assistant.change-set-too-large': 422,
  'assistant.change-set-invalid': 422,
  // The seller assistant's price list reader (phase 1, PR 5): a table that is not readable or
  // the seller's mapping that does not fit; the file's own codes are mapped by the controller.
  'price-list.prices-must-include-tax': 422,
  'price-list.empty': 422,
  'price-list.not-a-table': 422,
  'price-list.too-many-rows': 422,
  'price-list.too-many-columns': 422,
  'price-list.text-too-long': 413,
  // The picture or PDF reader (phase 4): the model's answer was not a table, or there was none.
  'price-list.photo-unreadable': 422,
  'price-list.photo-empty': 422,
  'price-list.mapping-invalid': 422,
  'price-list.mapping-needs-product-column': 422,
  'price-list.mapping-needs-price-or-stock': 422,
  // A buyer's photo of a shopping list (stage 3): the switch or its limit is off; the model's
  // answer was not a list, or there was none. The photo's own codes are mapped by the controller.
  'assistant.photo-off': 403,
  'assistant.photo-unreadable': 422,
  'assistant.photo-empty': 422,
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
  return closedObject(body, allowed, '');
}

/** A nested object of a body, closed the same way; paths are prefixed with `prefix`. */
export function closedObject(
  value: unknown,
  allowed: readonly string[],
  prefix: string,
): HttpException | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(400, 'validation.failed', { fields: [{ path: prefix, code: 'type' }] });
  }
  const unknown = Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .sort()
    .slice(0, 10)
    .map((key) => ({
      path: `${prefix === '' ? '' : `${prefix}.`}${Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�')}`,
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
    ASSISTANT_STATUS[error.code] ??
    ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
  if (status === undefined) {
    logger.error({
      msg: 'assistant.unmapped-refusal',
      code: error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return fail(500, 'internal');
  }
  if (error.fields !== undefined) return fail(status, error.code, { fields: error.fields });
  if (error.retryAfterSeconds !== undefined) {
    return fail(status, error.code, { retryAfterSeconds: error.retryAfterSeconds });
  }
  if (typeof error.actionKey === 'string') {
    return fail(status, error.code, { actionKey: error.actionKey });
  }
  const conflict = conflictDetails(error);
  if (conflict !== undefined) return fail(status, error.code, conflict);
  return fail(status, error.code);
}
