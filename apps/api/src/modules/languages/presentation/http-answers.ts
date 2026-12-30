import { HttpException, type Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';

// The parts of a languages route that every route shares: the error format
// `{ statusCode, code, details? }`, the closed JSON body and the status of each refusal.

export const LANGUAGES_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'languages.not-found': 404,
  'languages.conflict': 409,
  'languages.state-invalid': 409,
  'languages.gate-not-ready': 409,
  'languages.native-reviewer-cannot-publish': 409,
  'languages.native-review-missing': 409,
  'languages.scope-not-found': 404,
  'languages.own-scope': 409,
  'languages.sign-off-not-found': 404,
  'languages.legal-english-missing': 409,
  'languages.legal-english-changed': 409,
  'languages.legal-pages-unavailable': 503,
  'languages.fixed-lists-unavailable': 503,
  'languages.fixed-texts-changed': 409,
  'languages.native-review-done': 409,
  'languages.publisher-cannot-sign': 409,
  'file.infected': 422,
  'file.scan-unavailable': 503,
  'file.storage-unavailable': 503,
  'translations.key-not-found': 404,
  'translations.conflict': 409,
  'translations.rejected': 422,
  'translations.not-awaiting-approval': 409,
  'translations.own-text': 409,
  'translations.ai-draft': 409,
  'translations.columns-invalid': 422,
  'batch.too-large': 413,
  // The refusals of the translation file (the shared XLSX reader; the same statuses as the catalog's).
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
  'languages.preview-unavailable': 503,
  'languages.preview-invalid': 404,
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
    LANGUAGES_STATUS[error.code] ??
    ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
  if (status === undefined) {
    logger.error({
      msg: 'languages.unmapped-refusal',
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
  if (error.code === 'batch.too-large') {
    return fail(status, error.code, { max: error.max, total: error.total });
  }
  if (Array.isArray(error.columns)) return fail(status, error.code, { columns: error.columns });
  if (error.fields !== undefined) return fail(status, error.code, { fields: error.fields });
  if (Array.isArray(error.problems)) return fail(status, error.code, { problems: error.problems });
  if (typeof error.actionKey === 'string') {
    // The subject, when the server made it: what the code has to be for.
    const { actionKey, subject } = error;
    return fail(status, error.code, {
      actionKey,
      ...(typeof subject === 'string' ? { subject } : {}),
    });
  }
  if (typeof error.checksLeft === 'number') {
    return fail(status, error.code, { checksLeft: error.checksLeft });
  }
  return fail(status, error.code);
}
