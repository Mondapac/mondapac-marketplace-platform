import type { IncomingHttpHeaders } from 'node:http';
import type { NestApplicationOptions } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import type { Clock } from '@mondapac/shared-kernel';
import type { HttpLogger } from 'pino-http';
import { buildOpenApiDocument } from './openapi';
import { CLOCK } from './platform/clock/clock.module';
import type { AppConfig } from './platform/config/app-config';
import { APP_CONFIG } from './platform/config/config.module';
import { answerBodyError } from './platform/http/body-errors';
import { clientAddressKeyIdOf, clientAddressResolver } from './platform/http/client-address';
import { securityHeaders } from './platform/http/security-headers';
import { CSRF_HEADER } from './platform/call-context/csrf';
import { HTTP_LOGGER } from './platform/logging/logging.module';

/**
 * Options for creating the application, shared by the real server (main.ts) and the HTTP
 * tests. Nest's own body parser is off: `configureApp` mounts the parser after the request
 * logger (slice 0 item 5).
 */
export const APP_OPTIONS = {
  bufferLogs: true,
  bodyParser: false,
} as const satisfies NestApplicationOptions;

/** The path prefix of the Stripe webhook routes (`payments`), a raw-body route. */
export const STRIPE_WEBHOOK_PATH = '/payments/stripe/webhook/';

/** True for a request to the Stripe webhook, query string ignored. */
export function isStripeWebhookPath(url: string | undefined): boolean {
  const path = (url ?? '').split('?', 1)[0] ?? '';
  return path.startsWith(STRIPE_WEBHOOK_PATH);
}

const ONE_TAP_PATH = /^\/identity\/customer\/social\/google\/one-tap(?:\/|$)/i;
/** The largest body of a Google One Tap route: an ID token is about 1.2 KB. */
const ONE_TAP_BODY_LIMIT = 4096;

/** True for a JSON request to a Google One Tap route, query string ignored. */
export function isOneTapRequest(url: string | undefined, contentType: string | undefined): boolean {
  const path = (url ?? '').split('?', 1)[0] ?? '';
  const media = (contentType ?? '').split(';', 1)[0]!.trim().toLowerCase();
  return media === 'application/json' && ONE_TAP_PATH.test(path);
}

/** The real-time carrier webhook routes (`shipping`, SHP-03): signed over the raw body too. */
const CARRIER_WEBHOOK_PATH = /^\/shipping\/carriers\/[a-z0-9-]{1,32}\/webhook\//;

/** True for a request to a carrier webhook, query string ignored. */
export function isCarrierWebhookPath(url: string | undefined): boolean {
  const path = (url ?? '').split('?', 1)[0] ?? '';
  return CARRIER_WEBHOOK_PATH.test(path);
}

/** A base64 photo of 4 MiB is 5.6 million characters; the rest is the JSON around it. */
export const PRODUCT_IMAGE_BODY_LIMIT = '5800kb';
/** One site logo picture of at most 2 MiB as base64 (about 2.8 MB), plus the closed body. */
const SITE_LOGO_BODY_LIMIT = '3000kb';
const PRODUCT_IMAGE_PATH = /^\/catalog\/seller\/products\/[0-9a-fA-F-]{36}\/images\/?(?:\?.*)?$/;

export function isProductImageUploadRequest(
  method: string | undefined,
  url: string | undefined,
): boolean {
  return method === 'POST' && url !== undefined && PRODUCT_IMAGE_PATH.test(url);
}

/** A base64 store logo or banner of 4 MiB is 5.6 million characters; the rest is the JSON around it. */
const STORE_IMAGE_PATH = /^\/sellers\/store-profile\/(?:logo|banner)\/?(?:\?.*)?$/;

/**
 * The whole-profile save (`PUT /sellers/store-profile`) carries the About text and up to two
 * pictures: two base64 pictures of 4 MiB are 11.2 million characters, and the rest is the JSON
 * around them. The same cookie and CSRF pre-filter applies. The filter only checks that the cookie
 * and header are present (Hassan L-599-2): the API is reachable only through the panel BFF, which
 * caps the body before it relays, so a direct client is outside the deployment model. Keep the API
 * off the public network.
 */
const STORE_PROFILE_SAVE_BODY_LIMIT = '11700kb';
const STORE_PROFILE_SAVE_PATH = /^\/sellers\/store-profile\/?(?:\?.*)?$/;

/** A seller session cookie of any Market: `__Host-session-seller-<MARKET>=...`. */
const SELLER_SESSION_COOKIE = /(?:^|;\s*)__Host-session-seller-[A-Z][A-Z0-9_]{1,7}=[^;\s]/;

/**
 * True for a logo or banner upload that may carry the large body: a PUT to the route that holds a
 * seller session cookie and the CSRF header. Anything else gets the 64 KiB JSON parser, so an
 * anonymous or cross-site request cannot make the server read 5.8 MB before it is refused. This
 * is a cheap pre-filter only: the actor guard still checks the session and the CSRF token itself.
 */
export function isStoreProfileSaveRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'PUT' || url === undefined || !STORE_PROFILE_SAVE_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    SELLER_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

export function isStoreImageUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'PUT' || url === undefined || !STORE_IMAGE_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    SELLER_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

/** An admin's category image (categories package C3c): `PUT /catalog/admin/categories/<id>/image`. */
const CATEGORY_IMAGE_PATH = /^\/catalog\/admin\/categories\/[0-9a-fA-F-]{36}\/image\/?(?:\?.*)?$/;

/**
 * An admin's category tree import (categories C7a): `POST /catalog/admin/category-tree/import/dry-run`
 * and `.../apply`, a base64 file of at most 10 MiB (the Market's own cap is lower and checked by
 * the use case).
 */
const CATEGORY_IMPORT_PATH =
  /^\/catalog\/admin\/category-tree\/import\/(?:dry-run|apply)\/?(?:\?.*)?$/;

/**
 * An admin's translation file (language module phase 6): `POST /languages/admin/translations/import`,
 * a base64 XLSX file of at most 10 MiB.
 */
const TRANSLATION_IMPORT_PATH = /^\/languages\/admin\/translations\/import\/?(?:\?.*)?$/;

/** An admin's slide image (file storage pilot F9): `POST /storefront/admin/slide-images`. */
const SLIDE_IMAGE_PATH = /^\/storefront\/admin\/slide-images\/?(?:\?.*)?$/;

/** An admin's site logo picture (Appearance tab): `POST /storefront/admin/appearance/logo/images`. */
const SITE_LOGO_IMAGE_PATH = /^\/storefront\/admin\/appearance\/logo\/images\/?(?:\?.*)?$/;

/** An admin's brand picture (brands v2 phase 2): `POST /catalog/admin/brands/images`. */
const BRAND_IMAGE_PATH = /^\/catalog\/admin\/brands\/images\/?(?:\?.*)?$/;

/** An admin's SEO tab pictures (SEO tab, phase 1): the share image and the site icon. */
const SEO_IMAGE_PATH = /^\/storefront\/admin\/seo-images\/(?:share|site-icon)\/?(?:\?.*)?$/;

/** An admin session cookie of any Market: `__Host-session-admin-<MARKET>=...`. */
const ADMIN_SESSION_COOKIE = /(?:^|;\s*)__Host-session-admin-[A-Z][A-Z0-9_]{1,7}=[^;\s]/;

/**
 * True for a category tree import upload that may carry the large body: a POST to one of the two
 * routes that holds an admin session cookie and the CSRF header (the same pre-filter as the
 * category images). A cheap pre-filter only: the actor guard still checks the session and token.
 */
export function isCategoryImportUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !CATEGORY_IMPORT_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

/**
 * True for a slide image upload that may carry the large body (up to two pictures): a POST to the
 * route that holds an admin session cookie and the CSRF header, the same pre-filter as the
 * category images. A cheap pre-filter only: the actor guard still checks the session and token.
 */
export function isSlideImageUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !SLIDE_IMAGE_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

/**
 * True for a site logo picture upload that may carry the large body (one picture of at most 2 MiB as
 * base64): a POST to the route that holds an admin session cookie and the CSRF header, the same
 * pre-filter as the slide images. A cheap pre-filter only: the actor guard still checks both.
 */
export function isSiteLogoUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !SITE_LOGO_IMAGE_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

/**
 * True for an SEO tab picture upload (share image or site icon) that may carry the large body: a
 * POST to one of the two routes that holds an admin session cookie and the CSRF header, the same
 * pre-filter as the slide images. A cheap pre-filter only: the actor guard still checks both.
 */
export function isSeoImageUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !SEO_IMAGE_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

/**
 * True for a brand picture upload (a logo of at most 2 MiB or a header of at most 4 MiB, as base64)
 * that may carry the large body: a POST to the route that holds an admin session cookie and the
 * CSRF header, the same pre-filter as the category image. A cheap pre-filter only: the actor guard
 * still checks the session and the CSRF token itself.
 */
export function isBrandImageUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !BRAND_IMAGE_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

/**
 * True for a category image upload that may carry the large body: a PUT to the route that holds
 * an admin session cookie and the CSRF header (the same pre-filter as the store images, Hassan H4).
 * Anything else gets the 64 KiB JSON parser. A cheap pre-filter only: the actor guard still checks
 * the session and the CSRF token itself.
 */
export function isCategoryImageUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'PUT' || url === undefined || !CATEGORY_IMAGE_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

/** An admin's Check a photo (photo studio 3g): `POST /catalog/admin/photo-studio/check-photo`. */
const PHOTO_MARK_CHECK_PATH = /^\/catalog\/admin\/photo-studio\/check-photo\/?(?:\?.*)?$/;

/**
 * True for a Check a photo request that may carry the photo body: a POST to the route that holds an
 * admin session cookie and the CSRF header (the category image's pre-filter). Anything else gets
 * the 64 KiB JSON parser. A cheap pre-filter only: the actor guard still checks the session and
 * the CSRF token itself.
 */
export function isPhotoMarkCheckRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !PHOTO_MARK_CHECK_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

/** An admin's blog picture (blog media upload): `POST /blog/admin/media`. */
const BLOG_MEDIA_PATH = /^\/blog\/admin\/media\/?(?:\?.*)?$/;

/**
 * True for a blog picture upload that may carry the photo body: a POST to the route that holds an
 * admin session cookie and the CSRF header (the category image's pre-filter). Anything else gets
 * the 64 KiB JSON parser. A cheap pre-filter only: the actor guard still checks the session and
 * the CSRF token itself.
 */
export function isBlogMediaUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !BLOG_MEDIA_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

/** An admin's photo of a PLATFORM product (P1): `POST /catalog/admin/platform-products/<id>/images`. */
const PLATFORM_PRODUCT_IMAGE_PATH =
  /^\/catalog\/admin\/platform-products\/[0-9a-fA-F-]{36}\/images\/?(?:\?.*)?$/;

/**
 * True for an admin platform product photo upload that may carry the photo body: a POST to the
 * route that holds an admin session cookie and the CSRF header (the category image's pre-filter).
 * Anything else gets the 64 KiB JSON parser. A cheap pre-filter only: the actor guard still checks
 * the session and the CSRF token itself.
 */
export function isPlatformProductImageUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !PLATFORM_PRODUCT_IMAGE_PATH.test(url)) {
    return false;
  }
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

/**
 * A buyer's photo of their own review (reviews v2 phase 6): `POST /reviews/products/<id>/photos`,
 * one base64 photo of at most 4 MiB (the product photo body).
 */
const REVIEW_PHOTO_PATH = /^\/reviews\/products\/[0-9a-fA-F-]{36}\/photos\/?(?:\?.*)?$/;
/** A customer session cookie of any Market: `__Host-session-customer-<MARKET>=...`. */
const CUSTOMER_SESSION_COOKIE = /(?:^|;\s*)__Host-session-customer-[A-Z][A-Z0-9_]{1,7}=[^;\s]/;

/**
 * True for a review photo upload that may carry the photo body: a POST to the route that holds a
 * customer session cookie and the CSRF header (the store images' pre-filter, Hassan H4), so an
 * anonymous request never makes the server buffer a large body. A cheap pre-filter only: the actor
 * guard still checks the session and the CSRF token itself.
 */
export function isReviewPhotoUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !REVIEW_PHOTO_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    CUSTOMER_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

/**
 * A buyer's photo of a shopping list (buyer assistant stage 3): `POST /assistant/list-photos`, one
 * base64 photo of at most 2 MiB (2.8 million characters) and the visitor id. Guests may send it, so
 * the pre-filter is the BFF's proof of the client address instead of a session cookie: only a
 * request relayed by a BFF (the storefront's caps the body at 3 MiB before it relays) makes the
 * server buffer the larger body. A cheap pre-filter only: the use case checks everything else.
 */
export const LIST_PHOTO_BODY_LIMIT = '2900kb';
const LIST_PHOTO_PATH = /^\/assistant\/list-photos\/?(?:\?.*)?$/;

export function isListPhotoRequest(
  method: string | undefined,
  url: string | undefined,
  relayedByBff: boolean,
): boolean {
  return method === 'POST' && url !== undefined && LIST_PHOTO_PATH.test(url) && relayedByBff;
}

/** A base64 certificate file of 10 MiB is 14 million characters; the rest is the JSON around it. */
const CERTIFICATE_DOCUMENT_BODY_LIMIT = '14500kb';
// The admin platform import's upload (catalog design 14a): a base64 CSV file of at most 10 MiB, read
// as bytes at the same limit; its controller parses the JSON itself. Only this one route.
const PLATFORM_IMPORT_UPLOAD_PATH = /^\/catalog\/admin\/platform-imports\/?(?:\?.*)?$/;

export function isPlatformImportUploadRequest(
  method: string | undefined,
  url: string | undefined,
): boolean {
  return method === 'POST' && url !== undefined && PLATFORM_IMPORT_UPLOAD_PATH.test(url);
}
/** One photo of an admin import's photo step (photo studio 3h): `POST /catalog/admin/platform-imports/<id>/photos`. */
const PLATFORM_IMPORT_PHOTO_PATH =
  /^\/catalog\/admin\/platform-imports\/[0-9a-fA-F-]{36}\/photos\/?(?:\?.*)?$/;

/**
 * True for an import photo upload that may carry the photo body: a POST to the route that holds an
 * admin session cookie and the CSRF header (the category image's pre-filter). Anything else gets
 * the 64 KiB JSON parser. A cheap pre-filter only: the actor guard still checks the session and
 * the CSRF token itself.
 */
export function isPlatformImportPhotoRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !PLATFORM_IMPORT_PHOTO_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}
/**
 * True for a translation file upload that may carry the large body: the import route with an admin
 * session cookie and the CSRF header (the same pre-filter as the category import). A cheap
 * pre-filter only: the actor guard still checks the session and token.
 */
export function isTranslationImportUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !TRANSLATION_IMPORT_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

/**
 * An admin's record of the lawyer's sign-off of the legal pages (translation plan 3.3):
 * `POST /languages/admin/legal-sign-offs`, a base64 PDF of at most 5 MiB.
 */
const LEGAL_SIGN_OFF_PATH = /^\/languages\/admin\/legal-sign-offs\/?(?:\?.*)?$/;
/** A 5 MiB file in base64 (6.7 MiB) plus the other fields. */
const LEGAL_SIGN_OFF_BODY_LIMIT = '7200kb';

/**
 * True for a lawyer sign-off that may carry the file body: a POST to the route that holds an admin
 * session cookie and the CSRF header (the translation import's pre-filter). A cheap pre-filter only:
 * the actor guard still checks the session and token.
 */
export function isLegalSignOffUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !LEGAL_SIGN_OFF_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

/** An evidence file of a seller's tax registration (tax section PR 0.5): base64, at most 5 MiB. */
const TAX_EVIDENCE_UPLOAD_PATH =
  /^\/sellers\/admin\/[0-9a-f-]{36}\/tax-registration\/evidence\/?(?:\?.*)?$/i;
/** A 5 MiB file in base64 (6.7 MiB) and its field. */
const TAX_EVIDENCE_BODY_LIMIT = '7200kb';

/** The same cheap pre-filter as the lawyer sign-off: an admin session cookie and the CSRF header. */
export function isTaxEvidenceUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !TAX_EVIDENCE_UPLOAD_PATH.test(url)) return false;
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

/**
 * A fleet's invoice file (delivery cost report, phase 3): reading its columns
 * (`POST /shipping/admin/courier-invoices/file-columns`) and adding the invoice
 * (`POST /shipping/admin/courier-invoices`), a base64 file of at most 5 MiB each.
 */
const COURIER_INVOICE_UPLOAD_PATH =
  /^\/shipping\/admin\/courier-invoices(?:\/file-columns)?\/?(?:\?.*)?$/;
/** A 5 MiB file in base64 (6.7 MiB) plus the mapping. */
export const COURIER_INVOICE_BODY_LIMIT = '7200kb';

/** The same cheap pre-filter as the lawyer sign-off: an admin session cookie and the CSRF header. */
export function isCourierInvoiceUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !COURIER_INVOICE_UPLOAD_PATH.test(url)) {
    return false;
  }
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

// The attribute import's check and run (attributes package A9) take the same body: a base64 file of
// at most 10 MiB, read as bytes; their controller parses the JSON itself. Only these two routes.
const ATTRIBUTE_IMPORT_UPLOAD_PATH =
  /^\/catalog\/admin\/attribute-imports\/(?:check|run)\/?(?:\?.*)?$/;

export function isAttributeImportUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  if (method !== 'POST' || url === undefined || !ATTRIBUTE_IMPORT_UPLOAD_PATH.test(url)) {
    return false;
  }
  // A cheap pre-filter (an admin session cookie and the CSRF header) so an anonymous request does
  // not make the server buffer a large body; the actor guard still checks both itself.
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    ADMIN_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}
// The seller import's upload (catalog design 14c) takes the same body as the admin's, and its photo
// step (one base64 photo of at most 4 MiB per call) the photo body; both controllers parse the JSON
// themselves. Only these two routes, and only for a request that carries a seller session cookie and
// the CSRF header (the pre-filter of the store images): anything else gets the 64 KiB JSON parser.
const SELLER_IMPORT_UPLOAD_PATH = /^\/catalog\/seller\/imports\/?(?:\?.*)?$/;
const SELLER_IMPORT_PHOTO_PATH =
  /^\/catalog\/seller\/imports\/[0-9a-fA-F-]{36}\/photos\/?(?:\?.*)?$/;

function carriesSellerSessionAndCsrf(headers: IncomingHttpHeaders): boolean {
  const csrf = headers[CSRF_HEADER];
  return (
    typeof headers.cookie === 'string' &&
    SELLER_SESSION_COOKIE.test(headers.cookie) &&
    typeof csrf === 'string' &&
    csrf.length > 0
  );
}

// The seller assistant's price list read (seller assistant phase 1, PR 5; and the picture or PDF
// read of phase 4 on its own route): a base64 file of at most
// 5 MiB in a JSON body, read as bytes (the controller parses the JSON itself). Only this route, only
// with a seller session cookie and the CSRF header; anything else gets the 64 KiB JSON parser.
const SELLER_PRICE_LIST_BODY_LIMIT = '7200kb';
const SELLER_PRICE_LIST_PATH =
  /^\/assistant\/own\/seller-assistant\/price-(?:lists|files)\/?(?:\?.*)?$/;

export function isSellerPriceListRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  return (
    method === 'POST' &&
    url !== undefined &&
    SELLER_PRICE_LIST_PATH.test(url) &&
    carriesSellerSessionAndCsrf(headers)
  );
}

// The label photo reading of the seller's Food facts card (diet and allergen plan 8b, DA2 part 5):
// one base64 photo of at most 4 MiB in a JSON body, read as bytes (the controller parses the JSON
// itself). Only this route, only as POST, only with a seller session cookie and the CSRF header.
const SELLER_FOOD_LABEL_READ_PATH = /^\/catalog\/seller\/food-facts\/label-read\/?(?:\?.*)?$/;

export function isSellerFoodLabelReadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  return (
    method === 'POST' &&
    url !== undefined &&
    SELLER_FOOD_LABEL_READ_PATH.test(url) &&
    carriesSellerSessionAndCsrf(headers)
  );
}

export function isSellerImportUploadRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  return (
    method === 'POST' &&
    url !== undefined &&
    SELLER_IMPORT_UPLOAD_PATH.test(url) &&
    carriesSellerSessionAndCsrf(headers)
  );
}

export function isSellerImportPhotoRequest(
  method: string | undefined,
  url: string | undefined,
  headers: IncomingHttpHeaders = {},
): boolean {
  return (
    method === 'POST' &&
    url !== undefined &&
    SELLER_IMPORT_PHOTO_PATH.test(url) &&
    carriesSellerSessionAndCsrf(headers)
  );
}
const CERTIFICATE_DOCUMENT_PATH =
  /^\/certification\/seller\/certificates\/[0-9a-fA-F-]{36}\/documents\/?(?:\?.*)?$/;
/** An admin adds a file to a manufacturer certificate's draft (certification slice 15 part 2). */
const PRODUCT_CERTIFICATE_DOCUMENT_PATH =
  /^\/certification\/admin\/product-certificates\/[0-9a-fA-F-]{36}\/documents\/?(?:\?.*)?$/;
/** "My issuer is not listed" carries one certificate file too (certification slice 6). */
const ISSUER_REQUEST_PATH = /^\/certification\/seller\/issuer-requests\/?(?:\?.*)?$/;

export function isCertificateDocumentUploadRequest(
  method: string | undefined,
  url: string | undefined,
): boolean {
  return (
    method === 'POST' &&
    url !== undefined &&
    (CERTIFICATE_DOCUMENT_PATH.test(url) ||
      PRODUCT_CERTIFICATE_DOCUMENT_PATH.test(url) ||
      ISSUER_REQUEST_PATH.test(url))
  );
}

/**
 * HTTP-level setup shared by the real server (main.ts) and the HTTP tests, so what is
 * tested is what runs. The application must be created with {@link APP_OPTIONS}.
 *
 * Order: the request logger, the security headers, the client address (ADR-0037), the body
 * parser, then Nest's routes and guards. A request the parser rejects (malformed JSON, too
 * large) is therefore logged with its correlation id, and its answer carries the
 * `x-correlation-id` header (Security L4) and the security headers (item 6). A request whose
 * client address is refused is logged and carries the headers too, and its body is never parsed.
 */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get<AppConfig>(APP_CONFIG);
  app.disable('x-powered-by');
  // No proxy is trusted: `req.ip` is the socket's address, and nothing reads it. Behind a BFF the
  // client address is proven by the BFF instead (ADR-0037); never `true` (slice 0 item 6).
  app.set('trust proxy', false);
  app.enableShutdownHooks();

  app.use(app.get<HttpLogger>(HTTP_LOGGER));
  app.use(securityHeaders({ docsEnabled: config.apiDocsEnabled }));
  app.use(
    clientAddressResolver({ trust: config.clientAddressTrust, clock: app.get<Clock>(CLOCK) }),
  );
  // JSON only, at most 64 KiB, objects and arrays only. No CORS middleware until origins exist.
  // inflate: false - a compressed body is refused with 415, never decompressed (Hassan L1).
  // The Stripe webhook alone gets its body as raw bytes, because its signature is computed over
  // the exact bytes (Phase 5 package 2); so does a carrier's status webhook (SHP-03). Same limit
  // and no decompression; the JSON parser then skips that request, since this parser has already
  // read it.
  app.useBodyParser('raw', {
    type: (request) => isStripeWebhookPath(request.url) || isCarrierWebhookPath(request.url),
    limit: '64kb',
    inflate: false,
  });
  // The product photo route alone takes a larger body (a base64 photo of at most 4 MiB, catalog
  // slice 13), read as bytes; its controller parses the JSON itself. The JSON parser below then
  // skips that request, as it does for the webhook.
  app.useBodyParser('raw', {
    type: (request) => isProductImageUploadRequest(request.method, request.url),
    limit: PRODUCT_IMAGE_BODY_LIMIT,
    inflate: false,
  });
  // The store logo and banner routes take the same larger body (sellers slice 12 part 2), but only
  // for a request that carries a seller session cookie and the CSRF header (Hassan H4).
  app.useBodyParser('raw', {
    type: (request) => isStoreImageUploadRequest(request.method, request.url, request.headers),
    limit: PRODUCT_IMAGE_BODY_LIMIT,
    inflate: false,
  });
  // An admin's category image takes the same larger body (categories package C3c), only for a
  // request that carries an admin session cookie and the CSRF header.
  app.useBodyParser('raw', {
    type: (request) => isCategoryImageUploadRequest(request.method, request.url, request.headers),
    limit: PRODUCT_IMAGE_BODY_LIMIT,
    inflate: false,
  });
  // An admin's brand picture takes the same larger body (brands v2 phase 2), under the same
  // pre-filter as the category image.
  app.useBodyParser('raw', {
    type: (request) => isBrandImageUploadRequest(request.method, request.url, request.headers),
    limit: PRODUCT_IMAGE_BODY_LIMIT,
    inflate: false,
  });
  // An admin's category tree import takes a base64 file of at most 10 MiB (categories C7a), only
  // for a request that carries an admin session cookie and the CSRF header.
  app.useBodyParser('raw', {
    type: (request) => isCategoryImportUploadRequest(request.method, request.url, request.headers),
    limit: CERTIFICATE_DOCUMENT_BODY_LIMIT,
    inflate: false,
  });
  // An admin's translation file takes a base64 file of at most 10 MiB (language module phase 6),
  // only for a request that carries an admin session cookie and the CSRF header.
  app.useBodyParser('raw', {
    type: (request) =>
      isTranslationImportUploadRequest(request.method, request.url, request.headers),
    limit: CERTIFICATE_DOCUMENT_BODY_LIMIT,
    inflate: false,
  });
  // An admin's lawyer sign-off takes a base64 PDF of at most 5 MiB (language module phase 10), only
  // for a request that carries an admin session cookie and the CSRF header.
  app.useBodyParser('raw', {
    type: (request) => isLegalSignOffUploadRequest(request.method, request.url, request.headers),
    limit: LEGAL_SIGN_OFF_BODY_LIMIT,
    inflate: false,
  });
  // An evidence file of a seller's tax registration, under the same pre-filter.
  app.useBodyParser('raw', {
    type: (request) => isTaxEvidenceUploadRequest(request.method, request.url, request.headers),
    limit: TAX_EVIDENCE_BODY_LIMIT,
    inflate: false,
  });
  // A fleet's invoice file, only for a request that carries an admin session cookie and the CSRF header.
  app.useBodyParser('raw', {
    type: (request) => isCourierInvoiceUploadRequest(request.method, request.url, request.headers),
    limit: COURIER_INVOICE_BODY_LIMIT,
    inflate: false,
  });
  // An admin's slide image takes up to two such pictures in one body (file storage pilot F9), only
  // for a request that carries an admin session cookie and the CSRF header.
  app.useBodyParser('raw', {
    type: (request) => isSlideImageUploadRequest(request.method, request.url, request.headers),
    limit: STORE_PROFILE_SAVE_BODY_LIMIT,
    inflate: false,
  });
  // An admin's site logo picture takes one such picture, under the same pre-filter (Appearance tab).
  app.useBodyParser('raw', {
    type: (request) => isSiteLogoUploadRequest(request.method, request.url, request.headers),
    limit: SITE_LOGO_BODY_LIMIT,
    inflate: false,
  });
  // An admin's SEO tab picture (share image, site icon): one base64 picture, same pre-filter.
  app.useBodyParser('raw', {
    type: (request) => isSeoImageUploadRequest(request.method, request.url, request.headers),
    limit: STORE_PROFILE_SAVE_BODY_LIMIT,
    inflate: false,
  });
  // An admin's photo of a PLATFORM product takes the same body, under the same pre-filter (P1).
  app.useBodyParser('raw', {
    type: (request) =>
      isPlatformProductImageUploadRequest(request.method, request.url, request.headers),
    limit: PRODUCT_IMAGE_BODY_LIMIT,
    inflate: false,
  });
  // One photo of an admin import's photo step takes the same body, under the same pre-filter (3h).
  app.useBodyParser('raw', {
    type: (request) => isPlatformImportPhotoRequest(request.method, request.url, request.headers),
    limit: PRODUCT_IMAGE_BODY_LIMIT,
    inflate: false,
  });
  // An admin's blog picture takes the same body, under the same pre-filter (blog media upload).
  app.useBodyParser('raw', {
    type: (request) => isBlogMediaUploadRequest(request.method, request.url, request.headers),
    limit: PRODUCT_IMAGE_BODY_LIMIT,
    inflate: false,
  });
  // An admin's Check a photo takes the same body, under the same pre-filter (photo studio 3g).
  app.useBodyParser('raw', {
    type: (request) => isPhotoMarkCheckRequest(request.method, request.url, request.headers),
    limit: PRODUCT_IMAGE_BODY_LIMIT,
    inflate: false,
  });
  // The whole-profile save takes up to two such pictures in one body, under the same pre-filter.
  app.useBodyParser('raw', {
    type: (request) => isStoreProfileSaveRequest(request.method, request.url, request.headers),
    limit: STORE_PROFILE_SAVE_BODY_LIMIT,
    inflate: false,
  });
  // The certificate file routes (seller and admin) and the issuer request route alone take a still
  // larger body (a base64 file of at most 10 MiB, certification slices 4, 6 and 15), read as bytes;
  // their controllers parse the JSON themselves.
  app.useBodyParser('raw', {
    type: (request) => isCertificateDocumentUploadRequest(request.method, request.url),
    limit: CERTIFICATE_DOCUMENT_BODY_LIMIT,
    inflate: false,
  });
  // The platform import's upload takes the same larger body (a base64 file of at most 10 MiB, catalog
  // design 14a), read as bytes; its controller parses the JSON itself.
  app.useBodyParser('raw', {
    type: (request) => isPlatformImportUploadRequest(request.method, request.url),
    limit: CERTIFICATE_DOCUMENT_BODY_LIMIT,
    inflate: false,
  });
  app.useBodyParser('raw', {
    type: (request) => isAttributeImportUploadRequest(request.method, request.url, request.headers),
    limit: CERTIFICATE_DOCUMENT_BODY_LIMIT,
    inflate: false,
  });
  app.useBodyParser('raw', {
    type: (request) => isSellerImportUploadRequest(request.method, request.url, request.headers),
    limit: CERTIFICATE_DOCUMENT_BODY_LIMIT,
    inflate: false,
  });
  app.useBodyParser('raw', {
    type: (request) => isSellerPriceListRequest(request.method, request.url, request.headers),
    limit: SELLER_PRICE_LIST_BODY_LIMIT,
    inflate: false,
  });
  app.useBodyParser('raw', {
    type: (request) => isSellerImportPhotoRequest(request.method, request.url, request.headers),
    limit: PRODUCT_IMAGE_BODY_LIMIT,
    inflate: false,
  });
  // A label photo of the Food facts card takes the photo body, under the same pre-filter (DA2).
  app.useBodyParser('raw', {
    type: (request) => isSellerFoodLabelReadRequest(request.method, request.url, request.headers),
    limit: PRODUCT_IMAGE_BODY_LIMIT,
    inflate: false,
  });
  // A buyer's review photo takes the photo body, under the customer cookie and CSRF pre-filter.
  app.useBodyParser('raw', {
    type: (request) => isReviewPhotoUploadRequest(request.method, request.url, request.headers),
    limit: PRODUCT_IMAGE_BODY_LIMIT,
    inflate: false,
  });
  // A buyer's photo of a shopping list takes its photo body, only when relayed by a BFF.
  app.useBodyParser('raw', {
    type: (request) =>
      isListPhotoRequest(request.method, request.url, clientAddressKeyIdOf(request) !== undefined),
    limit: LIST_PHOTO_BODY_LIMIT,
    inflate: false,
  });
  // Google One Tap (guest sign-up phase 4): a credential from the browser, at most 4 KiB. The parser
  // below then skips the request, since this one has already read it.
  app.useBodyParser('json', {
    type: (request) => isOneTapRequest(request.url, request.headers['content-type']),
    limit: ONE_TAP_BODY_LIMIT,
    strict: true,
    inflate: false,
  });
  app.useBodyParser('json', { limit: '64kb', strict: true, inflate: false });
  app.use(answerBodyError);

  if (config.apiDocsEnabled) {
    // Built once, on the first request for it: it takes longer than the rest of the start-up.
    SwaggerModule.setup('docs', app, () => buildOpenApiDocument(app));
  }
}
