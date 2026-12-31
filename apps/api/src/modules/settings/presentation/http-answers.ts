import { HttpException, type Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';

// The parts of a settings route that every route shares: the error format
// `{ statusCode, code, details? }`, the closed JSON body and the status of each refusal.

export const SETTINGS_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'settings.conflict': 409,
  // Tax settings page (tax section PR 1.1).
  'settings.proposal-not-found': 404,
  'tax.second-admin-required': 409,
  'tax.second-admin-waiting': 409,
  'tax.second-admin-missing': 409,
  // Connections (ADR-0080).
  'settings.connection-not-found': 404,
  'settings.connection-draft-not-found': 404,
  'settings.connection-nothing-to-restore': 409,
  'settings.connection-nothing-to-remove': 409,
  'settings.connection-nothing-to-confirm': 409,
  'settings.connection-not-offered': 409,
  'settings.connections-no-key-store': 409,
  'settings.connection-high-risk': 409,
  'settings.connection-account-not-set': 409,
  'settings.connection-server-only': 409,
  'settings.connection-shared-by-markets': 409,
  'settings.connection-server-not-ready': 409,
  'settings.connections-unavailable': 503,
  'settings.mail-sending-not-ready': 409,
  'settings.connection-refused': 409,
  'settings.connection-no-answer': 409,
  'settings.connection-not-testable': 409,
  'settings.connection-nothing-to-test': 409,
  'settings.connection-tests-used-up': 429,
  // Law and tax rules (ADR-0076).
  'tax.second-admin-no-step': 409,
  'settings.law-rule-not-found': 404,
  'settings.law-rule-started': 409,
  'settings.law-rule-followed': 409,
  'settings.law-rule-cancel-notice': 409,
  'settings.law-rule-proposal-open': 409,
  // Blocked words page (unified blocked words phase 3).
  'blocked-words.category-not-found': 404,
  'blocked-words.category-not-empty': 409,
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
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  // AI Gateway G4c: an evaluation run the Market does not have; the admin's playground day used up.
  'ai.evaluation-not-found': 404,
  'ai.playground-limit-reached': 429,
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
    SETTINGS_STATUS[error.code] ??
    ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
  if (status === undefined) {
    logger.error({
      msg: 'settings.unmapped-refusal',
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
  if (error.fields !== undefined) return fail(status, error.code, { fields: error.fields });
  if (typeof error.actionKey === 'string') {
    return fail(status, error.code, { actionKey: error.actionKey });
  }
  // What the switch still waits for.
  if (typeof error.missing === 'string') {
    return fail(status, error.code, { missing: error.missing });
  }
  if (typeof error.retryAfterSeconds === 'number') {
    return fail(status, error.code, { retryAfterSeconds: error.retryAfterSeconds });
  }
  return fail(status, error.code);
}
