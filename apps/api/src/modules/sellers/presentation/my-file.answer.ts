import { conflictDetails } from '../../../platform/audit/change-trail';
import { HttpException } from '@nestjs/common';
import type { Result } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { ACCESS_DENIED_STATUS, type AccessDenied } from '../../../platform/authz';
import type { FieldProblem } from './my-file.body';

/**
 * The HTTP status of each failure code of the seller's draft use cases (sellers design 6.2, 8.3;
 * the error format of identity design 5.2: `{ statusCode, code, details? }`). Refusals of the
 * gate keep `ACCESS_DENIED_STATUS`. A refusal of a value (`validation.failed`, `phone.required`,
 * `timezone.not-selectable`, `slug.format`, `slug.reserved`, `identifier.format`, `identifier.checksum`) is 400, as identity answers `validation.failed` and
 * `password.rejected`; a state that forbids the request (an incomplete draft, an address outside
 * the areas, a number the register did not match, a submission already pending) is 409.
 */
export const MY_FILE_STATUS = {
  'validation.failed': 400,
  'phone.required': 400,
  'timezone.not-selectable': 400,
  'slug.format': 400,
  'minimum-order.currency': 400,
  'minimum-order.amount': 400,
  'delivery.day': 400,
  'delivery.window': 400,
  'delivery.cutoff': 400,
  'slug.reserved': 400,
  'slug.taken': 409,
  'identifier.format': 400,
  'identifier.checksum': 400,
  'search.too-broad': 400,
  'file.not-found': 404,
  'service-area.not-found': 404,
  'file.change-request-required': 409,
  'file.incomplete': 409,
  'file.already-submitted': 409,
  'file.nothing-to-withdraw': 409,
  'file.decision-in-progress': 409,
  'review.not-current-revision': 409,
  'review.identifier-claimed': 409,
  'review.activity-required': 409,
  'review.checklist-incomplete': 409,
  'review.checklist-changed': 409,
  'review.register-negative': 409,
  'review.manual-register-check-required': 409,
  'review.tax-registration-differs': 409,
  'review.no-register-lookup': 409,
  'review.no-register-name': 409,
  'register-name.not-shown': 409,
  'reminder.not-needed': 409,
  'reminder.stopped': 409,
  'reminder.limit-reached': 409,
  'reminder.too-soon': 409,
  'seller-access.owner-unverified': 409,
  'seller-access.reason-required': 400,
  'review.no-revision': 409,
  'address.outside-service-area': 409,
  'tax.effective-from-future': 409,
  'terms.outdated': 409,
  'seller-access.wrong-state': 409,
  'seller-access.reapply-limit': 409,
  'identifier.not-matched': 409,
  'conflict.stale': 409,
  'store-hours.switched-off': 409,
  'store-status.closed-now': 409,
  'store-status.orders-changed': 409,
  'request.throttled': 429,
  'lookup.limit': 429,
  'terms.unavailable': 503,
  'sellers.unavailable': 503,
  'access.unavailable': 503,
} as const;

/** An answer in the error format of identity design 5.2. */
export function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

/** Every failure a draft use case or the gate can answer with. */
export type MyFileError =
  | AccessDenied
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'file.incomplete'; readonly missing: readonly string[] }
  | { readonly code: 'review.checklist-incomplete'; readonly missing: readonly string[] }
  | {
      readonly code: 'terms.outdated';
      readonly document: string;
      readonly currentVersionNo: number;
    }
  | {
      readonly code: 'request.throttled' | 'lookup.limit';
      readonly retryAfterSeconds: number;
    }
  | {
      readonly code: Exclude<
        keyof typeof MY_FILE_STATUS,
        | 'validation.failed'
        | 'file.incomplete'
        | 'review.checklist-incomplete'
        | 'terms.outdated'
        | 'request.throttled'
        | 'lookup.limit'
      >;
      /** Set by an unavailable answer that is worth retrying shortly (a busy picture pipeline). */
      readonly retryAfterSeconds?: number;
    };

/** The response of a failure: codes, field paths and the retry delay only, never a value. */
export function errorOf(error: MyFileError, response: Response): HttpException {
  switch (error.code) {
    case 'validation.failed':
      return fail(MY_FILE_STATUS[error.code], error.code, { fields: error.fields });
    case 'file.incomplete':
      return fail(MY_FILE_STATUS[error.code], error.code, {
        fields: error.missing.map((path) => ({ path, code: 'required' })),
      });
    case 'review.checklist-incomplete':
      // The ids of the items left, so the page can point at them.
      return fail(MY_FILE_STATUS[error.code], error.code, { missing: error.missing });
    case 'terms.outdated':
      return fail(MY_FILE_STATUS[error.code], error.code, {
        document: error.document,
        currentVersionNo: error.currentVersionNo,
      });
    case 'request.throttled':
    case 'lookup.limit':
      response.setHeader('Retry-After', String(error.retryAfterSeconds));
      return fail(MY_FILE_STATUS[error.code], error.code, {
        retryAfterSeconds: error.retryAfterSeconds,
      });
    case 'access.unavailable':
      if ('retryAfterSeconds' in error && error.retryAfterSeconds !== undefined) {
        response.setHeader('Retry-After', String(error.retryAfterSeconds));
      }
      return fail(MY_FILE_STATUS[error.code], error.code);
    case 'access.seller-not-approved':
      return fail(ACCESS_DENIED_STATUS[error.code], error.code, error.details);
    case 'access.unauthenticated':
    case 'access.denied':
      return fail(ACCESS_DENIED_STATUS[error.code], error.code);
    case 'conflict.stale':
      // A page that names the winning save adds who and when; the rest stay bare.
      return fail(MY_FILE_STATUS[error.code], error.code, conflictDetails(error));
    default:
      return fail(MY_FILE_STATUS[error.code], error.code);
  }
}

/** The outcome code of an answer, for the route's log line. */
export const outcomeOf = <T>(result: Result<T, { readonly code: string }>, ok: string): string =>
  result.ok ? ok : result.error.code;
