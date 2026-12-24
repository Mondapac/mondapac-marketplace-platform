import { HttpException, type Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { lastChangedBody, type LastChanged } from '../../../platform/audit/change-trail';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';

// The parts of a storefront route that every route shares: the error format
// `{ statusCode, code, details? }`, the closed JSON body and the status of each refusal.

export const STOREFRONT_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'storefront.page-not-found': 404,
  'storefront.version-not-found': 404,
  'storefront.preview-not-available': 409,
  'storefront.preview-unavailable': 503,
  'storefront.preview-invalid': 404,
  'storefront.slot-not-found': 404,
  'storefront.placement-not-found': 404,
  'storefront.page-locked': 409,
  'storefront.page-archived': 409,
  /** Delete of a page buyers could have seen: archive it instead. */
  'storefront.page-published': 409,
  'storefront.slot-full': 409,
  'storefront.page-showcases-full': 409,
  'storefront.page-sliders-full': 409,
  'storefront.page-modules-full': 409,
  'storefront.page-sections-full': 409,
  'storefront.layout-changed': 409,
  'storefront.module-changed': 409,
  'storefront.page-has-layout': 409,
  'storefront.layout-not-offered': 409,
  'storefront.slug-taken': 409,
  'storefront.page-layout-not-found': 404,
  'storefront.page-layouts-full': 409,
  'storefront.nothing-to-publish': 409,
  'storefront.nothing-to-discard': 409,
  'storefront.draft-changed': 409,
  /** Page and showcases published together: one showcase refused, all rolled back (details.showcase). */
  'storefront.page-showcase-refused': 409,
  'storefront.page-own-draft': 409,
  /** Page schedules (page editor PR 4.1). */
  'storefront.page-scheduled': 409,
  'storefront.page-already-scheduled': 409,
  'storefront.page-legal-not-scheduled': 409,
  'storefront.schedule-not-found': 404,
  'storefront.conflict': 409,
  'storefront.site-menu-not-found': 404,
  /** A write of a menu that the older Menus form still edits. */
  'storefront.site-menu-not-open': 409,
  'storefront.mega-menu-not-found': 404,
  'storefront.mega-menus-full': 409,
  'storefront.mega-menu-version-limit': 409,
  /** Publish of a menu that still lacks something (details.fields names each place). */
  'storefront.mega-menu-incomplete': 409,
  /** Archive of the default menu: choose another default first. */
  'storefront.mega-menu-is-default': 409,
  /** Archive of a menu that pages were given, without the settings version the admin confirmed. */
  'storefront.mega-menu-in-use': 409,
  'storefront.mega-menu-pages-full': 409,
  'storefront.slider-not-found': 404,
  'storefront.slider-slide-not-found': 404,
  'storefront.sliders-full': 409,
  'storefront.slider-version-limit': 409,
  'storefront.slider-not-published': 409,
  /** Archive of a slider buyers may see: pause it first. */
  'storefront.slider-live': 409,
  /** Archive of a slider a page holds: remove it from the page first. */
  'storefront.slider-in-use': 409,
  'storefront.slider-slide-link': 409,
  'storefront.slider-slide-offer': 409,
  'storefront.slider-too-many-live': 409,
  /** Submit or publish of a slider that something stops (details.fields names each place). */
  'storefront.slider-incomplete': 409,
  'storefront.seo-version-not-found': 404,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'storefront.slide-not-found': 404,
  'storefront.slide-version-not-found': 404,
  'storefront.slide-archived': 409,
  'storefront.slide-version-limit': 409,
  'storefront.slide-no-draft': 409,
  'storefront.slide-draft-changed': 409,
  'storefront.slide-not-submitted': 409,
  'storefront.slide-ended': 409,
  'storefront.slide-not-live': 409,
  'storefront.slide-not-paused': 409,
  'storefront.slide-position-full': 409,
  'storefront.slide-link-invalid': 409,
  'storefront.slide-order-mismatch': 409,
  'storefront.popup-not-found': 404,
  'storefront.popup-archived': 409,
  'storefront.popup-version-limit': 409,
  'storefront.popup-version-not-found': 404,
  'storefront.popup-version-unreadable': 409,
  'storefront.popup-no-draft': 409,
  'storefront.popup-draft-changed': 409,
  'storefront.popup-not-submitted': 409,
  'storefront.popup-own-draft': 409,
  'storefront.popup-ended': 409,
  'storefront.popup-not-live': 409,
  'storefront.popup-not-paused': 409,
  'storefront.popup-target-invalid': 409,
  'storefront.popup-target-not-served': 409,
  'storefront.showcase-not-found': 404,
  'storefront.showcase-archived': 409,
  'storefront.showcase-version-limit': 409,
  'storefront.showcase-no-draft': 409,
  'storefront.showcase-draft-changed': 409,
  'storefront.showcase-checks-failed': 409,
  'storefront.showcase-ended': 409,
  'storefront.showcase-not-live': 409,
  'storefront.showcase-not-paused': 409,
  'storefront.showcase-window-published': 409,
  'storefront.showcase-in-use': 409,
  'storefront.slide-image-not-found': 404,
  'storefront.site-logo-image-not-found': 404,
  'storefront.seo-image-not-found': 404,
  'file.not-square': 422,
  'file.too-large': 413,
  'file.unsupported-type': 415,
  'file.too-many-pixels': 422,
  'file.too-small': 422,
  'file.bad-shape': 422,
  'file.unreadable': 422,
});

export function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

/** The JSON-only check and the closed object of a body: no key outside `allowed`, no array, no scalar. */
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
    STOREFRONT_STATUS[error.code] ??
    ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
  if (status === undefined) {
    logger.error({
      msg: 'storefront.unmapped-refusal',
      code: error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return fail(500, 'internal');
  }
  if (error.fields !== undefined) return fail(status, error.code, { fields: error.fields });
  if (Array.isArray(error.checks)) return fail(status, error.code, { checks: error.checks });
  if (typeof error.showcase === 'object' && error.showcase !== null) {
    return fail(status, error.code, { showcase: error.showcase });
  }
  if (typeof error.actionKey === 'string') {
    return fail(status, error.code, { actionKey: error.actionKey });
  }
  if (error.lastChanged !== undefined && error.lastChanged !== null) {
    return fail(status, error.code, {
      lastChanged: lastChangedBody(error.lastChanged as LastChanged),
    });
  }
  if (typeof error.retryAfterSeconds === 'number') {
    return fail(status, error.code, { retryAfterSeconds: error.retryAfterSeconds });
  }
  return fail(status, error.code);
}
