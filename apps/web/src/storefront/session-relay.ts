// The buyer site's one relay to the API for the routes that carry the buyer's session or guest
// cart (ADR-0034 decision 3; storefront session design, approved 2026-10-20; the same rules as
// the panels' relay, apps/seller/src/server/bff.ts). Pure functions over `Request` and
// `Response`, so they are tested without a server. Only a closed list of cart, customer-session
// and customer-account paths crosses, only
// the two cookies of the host's Market go to the API and only those two come back, and an unsafe
// request must be same-origin before it is sent on.

import 'server-only';
import {
  CLIENT_ADDRESS_HEADER,
  MissingClientAddressError,
  signForRequest,
} from '@mondapac/panel-server/signer';
import { storefrontHostFor, type StorefrontApiConfig, type StorefrontHost } from './config.ts';
import { isOrderReference, isPartReference } from '../account/order-reference.ts';
import { isSocialTarget, relaySocialSignIn } from './social-sign-in-relay.ts';
import { CAMPAIGN_COOKIE, rememberedLinkOf } from '../campaign-link/campaign-link.ts';
import { CONSENT_COOKIE, consentOf } from '../consent/consent.ts';

/** The paths the buyer site may reach with cookies, by method: the cart and the customer's own
 * session and account. */
const ALLOWED: Readonly<Record<string, ReadonlySet<string>>> = {
  GET: new Set([
    'cart',
    // The signed-in customer's saved-for-later list (cart v4).
    'cart/saved',
    'identity/customer/session',
    // The Market's password length rule, for the Create account form (public).
    'identity/customer/password-rules',
    // The sign-in providers configured for the Market (public; empty hides the Google button).
    'identity/customer/social/providers',
    // The customer's own address book (customers package 1).
    'customers/me/addresses',
    // Whether the customer may delete the account, and their open deletion request, if any
    // (customers package 5a and 5b; screens: account deletion).
    'customers/me/account-deletion',
    'customers/me/deletion-requests/current',
    // The buyer's own reviews: what waits for one, and what was written (reviews package 3).
    'reviews/me/to-review',
    'reviews/me',
    // Whether the buyer assistant shows to this visitor (`?visitor=&lang=` only; see ASSISTANT).
    'assistant/storefront',
    // A signed-in buyer's own conversations (history, F2; `?cursor=&limit=` only).
    'assistant/conversations',
    // The customer's followed stores (My stores; `?cursor=&limit=` only) and the store they joined
    // through (customers management phases 3 and 4a).
    'customers/me/followed-stores',
    'customers/me/store-invitation',
    // The buyer's own notices (reviews v2 phase 5; `?before=&show=` only) and their unread count.
    'notifications/me/notices',
    'notifications/me/notices/unread-count',
    // The buyer's own devices with marketing notifications (marketing plan PR 5.5).
    'notifications/me/push',
    // The buyer's own store credit: balance, held and expiring soon ("You" hub PR 3). Read only;
    // the API takes the customer from the session and answers 404 while the wallet is off.
    'wallet/me',
    // The buyer's own level in the buyer club (membership plan, PR 1.3). Read only; the API takes
    // the buyer from the session and answers 404 while the club is off.
    'memberships/me/club',
    // The buyer's own coupons and added codes (marketing plan PR 1.5; the Rewards page). The API takes
    // the buyer from the session; the admin's coupon routes stay out.
    'promotions/coupons/mine',
    // The buyer's own code to invite friends with, and the invite they came by (marketing plan PR
    // 3.4). The admin's referral routes stay out.
    'promotions/referral/me',
    'promotions/referral/invite',
    // What the buyer saved this year, and their history of rewards (marketing plan PR 3.9).
    'orders/savings',
    'promotions/rewards/history',
    // The buyer's points, and what a purchase gives them (marketing plan PR 6.4). The admin's loyalty
    // routes stay out.
    'loyalty/mine',
    'loyalty/mine/earning',
    // The buyer's own food preferences, kept only with consent (diet and allergen plan, DA5).
    'customers/me/food-preferences',
    // The customer's marketing email consent, for the switch in Settings.
    'customers/me/email-preferences',
  ]),
  POST: new Set([
    // A photo of a handwritten shopping list for the buyer assistant (stage 3): the larger photo
    // body; the API reads the lines and keeps nothing.
    'assistant/list-photos',
    // The buyer marks every own notice read (opening Notifications).
    'notifications/me/notices/read-all',
    // Turn marketing notifications on in this browser (the consent, with the version of its words),
    // and keep one that is on when the site opens.
    'notifications/me/push/devices',
    'notifications/me/push/devices/confirm',
    'cart/items',
    'cart/merge',
    'cart/saved',
    'identity/customer/sign-in',
    'identity/customer/sign-out',
    'identity/customer/confirm-email',
    // Create account (email and password) and "send it again"; the same answer for every address.
    'identity/customer/sign-up',
    'identity/customer/verification-email',
    // Sign in with an emailed code: ask for it, check it, and (new address) create the account on
    // the Welcome step. These three alone carry the code cookie (scope 'code').
    'identity/customer/email-code',
    'identity/customer/email-code/verify',
    'identity/customer/email-code/sign-up',
    // Google One Tap (guest sign-up PR 4.1c): begin, Google's answer, "Create account" and "Not now".
    // Their cookies are their own (scope 'one-tap'); all but the last need the buyer's consent.
    'identity/customer/social/google/one-tap/start',
    'identity/customer/social/google/one-tap',
    'identity/customer/social/google/one-tap/confirm',
    'identity/customer/social/google/one-tap/dismiss',
    // The signed-in buyer confirms with an emailed code before store credit is spent: ask, check.
    // The session cookie and its CSRF token only, never the code cookie above.
    'identity/customer/credit-confirmation',
    'identity/customer/credit-confirmation/verify',
    // Forgot password: the mailed link (one answer for every address), then the new password with
    // the link's token. Neither reads a session.
    'identity/customer/password-reset-email',
    'identity/customer/reset-password',
    // A new sign-in email support asked for: the mailed link's token and the account's password.
    // Reads no session and opens none.
    'identity/customer/email-change/confirm',
    // The customer's own password: the current one and the new one.
    'identity/customer/change-password',
    'customers/me/addresses',
    // The customer joins a store through its invite link (body `{ token }`).
    'customers/me/store-invitation',
    // The customer asks to delete the account (the request waits, then the job erases it).
    'customers/me/deletion-requests',
    // The buyer adds a code to their account (body `{ code }`; marketing plan PR 1.5).
    'promotions/coupons',
    // The buyer uses a friend's code (body `{ code }`; marketing plan PR 3.4).
    'promotions/referral/apply',
    // The buyer turns points into a reward (marketing plan PR 6.4).
    'loyalty/redemptions',
    // The delivery methods and prices of the basket for a saved address (delivery models, pkg 5).
    'orders/delivery-quotes',
    // Pay: the cart becomes an order, paid by card on our page (a Stripe confirmation token,
    // manual capture). The server prices the order.
    'orders/pay',
    // What Pay would charge now, discounts included (BUG-054); nothing is reserved or charged.
    'orders/summary',
    // The buyer writes a product review (reviews package 3).
    'reviews/products',
    // The buyer reports a mistake in a product's diet and allergen facts (body `{ productId,
    // reason }`; diet and allergen plan section 8).
    'catalog/food-facts/reports',
    // The address search of Deliver to: what was typed, and the suburb at a pin. A guest asks these
    // too, so they cross with no cookie (scope 'none').
    'shipping/address-search/places',
    'shipping/address-search/suburb',
    // The street address at a pin, and a picked address in the form that may be saved: a signed-in
    // buyer alone.
    'shipping/address-search/address',
    'shipping/address-search/keep',
    // Showcases shown or clicked on the page (showcases phase 5): aggregate counts only. Crosses
    // with no cookie at all (scope 'none'); the API reads none either.
    'engagement/showcases',
    // Modules of a published page shown or clicked (page editor phase 5): the same, no cookie.
    'engagement/blocks',
    // Slides of the page's sliders seen or clicked (slider PR 4.1): the same, no cookie.
    'engagement/sliders',
    // The popup shown, used or closed (popup upgrade PR 2.1): the same, no cookie. The page posts
    // to `/api/popup/event`.
    'engagement/popups',
    'engagement/sign-up-steps',
    // The product a buyer viewed (personal showcases, phase 5): ids only. Crosses with the session
    // and the engagement guest cookie both ways (scope 'engagement'); the relay, not the page,
    // adds `Engagement-Consent: granted`, and only when the buyer accepted Personalization.
    'engagement/events',
  ]),
  PUT: new Set([
    // The customer's own display name and storefront look (buyer account backend).
    'identity/customer/profile/display-name',
    'identity/customer/profile/appearance',
    'identity/customer/profile/language',
    // Marketing email consent: the Welcome step's box (sent only when ticked) and the switch in
    // Settings.
    'customers/me/email-preferences',
    // Keep the food preferences; the body carries the ticked consent and its text version.
    'customers/me/food-preferences',
  ]),
  DELETE: new Set([
    // The customer cancels their own pending deletion request.
    'customers/me/deletion-requests/current',
    // Remove the food preferences (withdraws the consent).
    'customers/me/food-preferences',
    // Stop marketing notifications on every device (withdraws the consent).
    'notifications/me/push',
  ]),
};

/** Paths with one resource id (`:id`, a UUID), by method. */
const ALLOWED_WITH_ID: Readonly<Record<string, readonly string[]>> = {
  GET: [
    // Whether the customer follows one store, and the store's Follow gift (public).
    'customers/me/followed-stores/:id',
    'promotions/stores/:id/follow-gift',
    // One of the signed-in buyer's own assistant conversations, with its messages (history).
    'assistant/conversations/:id',
    // One rendition of the buyer's own review photo (reviews v2 phase 6), a JPEG the API wrote.
    'reviews/me/photos/:id/:size',
    // One of the buyer's own orders: the confirmation page reads it until Stripe's signed event
    // confirms the payment (BUG-044). The API answers 404 for another customer's order.
    'orders/:id',
    // How it went with the points the buyer used.
    'loyalty/redemptions/:id',
  ],
  POST: [
    'customers/me/addresses/:id/default',
    // The buyer marks one own notice read.
    'notifications/me/notices/:id/read',
    'cart/saved/:id/move-to-cart',
    // The buyer rates one delivered seller order.
    'reviews/seller-orders/:id/rating',
    // The buyer reports a published review to the moderators (by the id the public list shows).
    'reviews/products/:id/report',
    // One photo onto the buyer's own review (reviews v2 phase 6): the larger photo body.
    'reviews/products/:id/photos',
    // A new pickup code for one ready pickup part of the buyer's own order (order id, seller id;
    // the API answers only the order's own customer). BUG-050.
    'orders/:id/pickup/:id/regenerate',
    // The buyer cancels one seller's part of their own order, free, until it is ready (order id,
    // seller order id; the API answers only the order's own customer). Seller accept flow.
    'orders/:id/seller-orders/:id/cancel',
    // One message to the buyer assistant; the answer is a `text/event-stream`.
    'assistant/conversations/:id/messages',
    // A thumbs up or down on one assistant message (`:pos` is its position, 1 to 60).
    'assistant/conversations/:id/messages/:pos/feedback',
  ],
  // The buyer edits their own review.
  PATCH: ['reviews/products/:id'],
  PUT: [
    'cart/items/:id',
    'customers/me/addresses/:id',
    'customers/me/followed-stores/:id',
    // The buyer marks a published review helpful (by the id the public list shows).
    'reviews/products/:id/helpful',
  ],
  DELETE: [
    'customers/me/followed-stores/:id',
    'cart/items/:id',
    'customers/me/addresses/:id',
    'cart/saved/:id',
    'reviews/products/:id',
    // The buyer takes a helpful vote back.
    'reviews/products/:id/helpful',
    // The buyer takes one photo off their own review (review id, photo id).
    'reviews/products/:id/photos/:id',
    // The buyer deletes one of their own assistant conversations.
    'assistant/conversations/:id',
    // The buyer turns marketing notifications off on one own device.
    'notifications/me/push/devices/:id',
  ],
};

/** The answers that start a customer session; a guest cart is merged into it right after. */
const SIGNS_IN: ReadonlySet<string> = new Set([
  'identity/customer/sign-in',
  'identity/customer/confirm-email',
  // A correct code (an existing account) or the Welcome step; not the `welcome-required` answer.
  'identity/customer/email-code/verify',
  'identity/customer/email-code/sign-up',
  // Google One Tap: a connected account, or "Create account"; not the other answers.
  'identity/customer/social/google/one-tap',
  'identity/customer/social/google/one-tap/confirm',
]);

/** The three routes of the emailed code: the only ones whose cookies include the code cookie. */
const CODE_TARGETS: ReadonlySet<string> = new Set([
  'identity/customer/email-code',
  'identity/customer/email-code/verify',
  'identity/customer/email-code/sign-up',
]);

/** The routes of Google One Tap that need the buyer's consent, and the one that only ends a try. */
const ONE_TAP_ASKS: ReadonlySet<string> = new Set([
  'identity/customer/social/google/one-tap/start',
  'identity/customer/social/google/one-tap',
  'identity/customer/social/google/one-tap/confirm',
]);
const ONE_TAP_DISMISS = 'identity/customer/social/google/one-tap/dismiss';
const isOneTapTarget = (target: string): boolean =>
  ONE_TAP_ASKS.has(target) || target === ONE_TAP_DISMISS;
/** The API checks Google's token on these, for which it may have to fetch Google's keys. */
export const ONE_TAP_TIMEOUT_MS = 15_000;

/** A message position of an assistant conversation (1 to 60): 1 to 60, no leading zero. */
const MESSAGE_POSITION = /^([1-9]|[1-5][0-9]|60)$/;

/** A rendition of a review photo: the two sizes the API writes. */
const PHOTO_SIZE = /^(large|thumb)$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function matches(template: string, path: readonly string[]): boolean {
  const parts = template.split('/');
  return (
    parts.length === path.length &&
    parts.every((part, index) =>
      part === ':id'
        ? UUID.test(path[index] ?? '')
        : part === ':pos'
          ? MESSAGE_POSITION.test(path[index] ?? '')
          : part === ':size'
            ? PHOTO_SIZE.test(path[index] ?? '')
            : part === path[index],
    )
  );
}

/** A store address, as the public store read takes it (`GET sellers/stores/:slug`). */
const STORE_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function isSessionPathAllowed(method: string, path: readonly string[]): boolean {
  if (ALLOWED[method]?.has(path.join('/')) === true) return true;
  // My stores names each row by its public store read (name and logo).
  if (
    method === 'GET' &&
    path.length === 3 &&
    path[0] === 'sellers' &&
    path[1] === 'stores' &&
    path[2] !== undefined &&
    path[2].length <= 50 &&
    STORE_SLUG.test(path[2])
  )
    return true;
  return (ALLOWED_WITH_ID[method] ?? []).some((template) => matches(template, path));
}

/**
 * The buyer assistant's two routes (F1). They get a few things no other relayed path gets: the
 * assistant's own guest cookie both ways, the `x-assistant-preview` request header, the two query
 * parameters of the storefront read and the longer wait of a model answer. Nothing else changes.
 */
export const isAssistantPath = (path: readonly string[]): boolean => path[0] === 'assistant';

/** The server gives up on a model answer at 25 s; the relay waits a little longer than that. */
export const ASSISTANT_TIMEOUT_MS = 30_000;

/** The preview token's header, and the shape a token must have to cross (never logged). */
const PREVIEW_HEADER = 'x-assistant-preview';
const PREVIEW_SHAPE = /^[A-Za-z0-9._-]{20,300}$/;

const VISITOR_SHAPE = /^[A-Za-z0-9_-]{16,64}$/;
const LANG_SHAPE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;

/**
 * The query the storefront read passes on: `visitor` and `lang`, each only when well shaped, and
 * nothing else. Any other path takes no query (the relay never forwarded one).
 */
export function assistantQuery(url: string): string {
  let params: URLSearchParams;
  try {
    params = new URL(url).searchParams;
  } catch {
    return '';
  }
  const kept = new URLSearchParams();
  const visitor = params.get('visitor');
  if (visitor !== null && VISITOR_SHAPE.test(visitor)) kept.set('visitor', visitor);
  const lang = params.get('lang');
  if (lang !== null && LANG_SHAPE.test(lang)) kept.set('lang', lang);
  const text = kept.toString();
  return text === '' ? '' : `?${text}`;
}

const CURSOR_SHAPE = /^[A-Za-z0-9._~=-]{1,300}$/;
const LIMIT_SHAPE = /^[0-9]{1,3}$/;

/** The query of a buyer's own paged list: `cursor` and `limit`, each only when well shaped, and nothing else. */
export function myStoresQuery(url: string): string {
  let params: URLSearchParams;
  try {
    params = new URL(url).searchParams;
  } catch {
    return '';
  }
  const kept = new URLSearchParams();
  const cursor = params.get('cursor');
  if (cursor !== null && CURSOR_SHAPE.test(cursor)) kept.set('cursor', cursor);
  const limit = params.get('limit');
  if (limit !== null && LIMIT_SHAPE.test(limit)) kept.set('limit', limit);
  const text = kept.toString();
  return text === '' ? '' : `?${text}`;
}

const NOTICE_ID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOTICE_SHOW = new Set(['unread', 'read', 'all']);

/** The buyer's notices query: `before` (a notice id) and `show`, each only when well shaped. */
export function noticesQuery(url: string): string {
  let params: URLSearchParams;
  try {
    params = new URL(url).searchParams;
  } catch {
    return '';
  }
  const kept = new URLSearchParams();
  const before = params.get('before');
  if (before !== null && NOTICE_ID_SHAPE.test(before)) kept.set('before', before);
  const show = params.get('show');
  if (show !== null && NOTICE_SHOW.has(show)) kept.set('show', show);
  const text = kept.toString();
  return text === '' ? '' : `?${text}`;
}

const SHOP_IDS = /^[0-9a-f-]{36}(?:,[0-9a-f-]{36}){0,49}$/;

/** The shops of `loyalty/mine/earning` (`shops`: up to 50 ids); anything else is left out. */
export function earningQuery(url: string): string {
  let shops: string | null;
  try {
    shops = new URL(url).searchParams.get('shops');
  } catch {
    return '';
  }
  return shops !== null && SHOP_IDS.test(shops) ? `?shops=${shops}` : '';
}

/** The largest request body the relay passes on. */
const MAX_BODY_BYTES = 16 * 1024;
/**
 * The body of a review photo upload (reviews v2 phase 6): the browser shrinks the photo to a JPEG
 * of at most 1600 px first (well under 1 MB), sent as base64. 3 MiB leaves room for a large one;
 * the API checks the photo itself (4 MiB, scanned, written again).
 */
export const MAX_PHOTO_BODY_BYTES = 3 * 1024 * 1024;
/** The photo is scanned and decoded before the API answers: it may take longer than a write. */
export const PHOTO_TIMEOUT_MS = 20_000;
/** The list photo is read by a model before the API answers (its own limit is 30 s). */
export const LIST_PHOTO_TIMEOUT_MS = 40_000;
/** Whether a request is the assistant's list photo (stage 3), the other path with the larger body. */
export const isListPhotoUpload = (method: string, path: readonly string[]): boolean =>
  method === 'POST' && path.length === 2 && path[0] === 'assistant' && path[1] === 'list-photos';
/** Whether a request is the review photo upload (one of the two paths with the larger body). */
export const isReviewPhotoUpload = (method: string, path: readonly string[]): boolean =>
  method === 'POST' &&
  path.length === 4 &&
  path[0] === 'reviews' &&
  path[1] === 'products' &&
  UUID.test(path[2] ?? '') &&
  path[3] === 'photos';
/** How long the API may take to answer before the relay gives up. */
export const RELAY_TIMEOUT_MS = 5000;
/** An address search asks the outside service once or twice in a row, 4 s each at most. */
export const ADDRESS_SEARCH_TIMEOUT_MS = 9_000;
const ADDRESS_SEARCH = 'shipping/address-search/';
/**
 * Pay waits longer (BUG-041): the API calls Stripe up to three times on it, each
 * with its own 10 s limit, before it answers. Given up after 5 s, a payment that was still
 * running was told to the buyer as "nothing was charged".
 */
export const PAYMENT_TIMEOUT_MS = 60_000;
/** The route that turns the cart into an order; its wait is {@link PAYMENT_TIMEOUT_MS}. */
const PAYMENT_TARGETS: ReadonlySet<string> = new Set(['orders/pay']);
/**
 * The card Pay route: once it was sent, an answer the relay never got says nothing about the
 * card, so it is answered as `payment.outcome-unknown` (504), never as "unavailable". The buyer is
 * then told the payment is being checked, not that nothing was charged.
 */
const CARD_PAY_TARGET = 'orders/pay';
/** The answer of a Pay whose outcome the relay could not hear. */
const OUTCOME_UNKNOWN = { status: 504, code: 'payment.outcome-unknown' } as const;
/**
 * The guest-cart merge's own, shorter limit: the sign-in answer and its session cookie wait for
 * it (Hassan, PR #461 finding 1).
 */
export const MERGE_TIMEOUT_MS = 2000;
/** A read (GET) may come from the site itself, a typed address or bookmark, or an old browser. */
const READ_FETCH_SITES: ReadonlySet<string | null> = new Set(['same-origin', 'none', null]);

/** Request headers that cross to the API besides the cookie. Everything else is dropped. */
const FORWARDED_REQUEST_HEADERS = [
  'content-type',
  'accept',
  'origin',
  'sec-fetch-site',
  'x-csrf-token',
  'user-agent',
  // Global Privacy Control: the showcase counts count nothing when the browser sends it.
  'sec-gpc',
] as const;

/** Response headers that cross back to the browser (Set-Cookie is handled on its own). */
const FORWARDED_RESPONSE_HEADERS = [
  'content-type',
  'retry-after',
  'x-content-type-options',
] as const;

const CORRELATION_HEADER = 'x-correlation-id';

/** One structured line per failed relay: ids and codes only, never a body, cookie or token. */
export type RelayLog = (line: Record<string, string | number>) => void;
export const stdoutLog: RelayLog = (line) => console.log(JSON.stringify(line));

/** The two cookies of a Market that the API reads for a buyer: the session and the guest cart. */
export function sessionCookieNames(marketId: string): {
  readonly session: string;
  readonly guestCart: string;
  /** The assistant's own guest cookie; crosses on the assistant routes only. */
  readonly assistantGuest: string;
  /** The emailed-code cookie; crosses on the three email-code routes only. */
  readonly code: string;
  /** The social sign-in flow cookie; crosses on the provider start and callback only. */
  readonly social: string;
  /** The behaviour cookie of a consenting guest; crosses on the engagement events route only. */
  readonly engagementGuest: string;
  /** Google One Tap: the browser that began, and an account that waits for "Create account". */
  readonly oneTap: string;
  readonly oneTapTicket: string;
} {
  return {
    session: `__Host-session-customer-${marketId}`,
    guestCart: `__Host-cart-guest-${marketId}`,
    assistantGuest: `__Host-assistant-guest-${marketId}`,
    /** The emailed-code cookie of the browser that asked; crosses on the three code routes only. */
    code: `__Host-code-customer-${marketId}`,
    /** The social sign-in flow cookie; crosses on the provider start and callback only. */
    social: `__Host-social-customer-${marketId}`,
    engagementGuest: `__Host-engagement-guest-${marketId}`,
    oneTap: `__Host-one-tap-customer-${marketId}`,
    oneTapTicket: `__Host-one-tap-ticket-customer-${marketId}`,
  };
}

/**
 * Which cookies a path may carry: the cart and session ones, the session and assistant ones, or on
 * the three email-code routes the code cookie (and, back to the browser, the session and guest-cart
 * cookies a sign-in sets).
 */
function allowedNames(marketId: string, scope: CookieScope): readonly string[] {
  if (scope === 'none') return [];
  const names = sessionCookieNames(marketId);
  if (scope === 'assistant') return [names.session, names.assistantGuest];
  if (scope === 'code') return [names.code];
  // The callback reads the session (connecting Google to the signed-in account) and the flow.
  if (scope === 'social') return [names.session, names.social];
  // One Tap reads the session too: the API refuses to replace one that is there.
  if (scope === 'one-tap') return [names.session, names.oneTap, names.oneTapTicket];
  // The behaviour route: who the shopper is (account or consenting guest), never the cart.
  if (scope === 'engagement') return [names.session, names.engagementGuest];
  return [names.session, names.guestCart];
}

export type CookieScope =
  'session' | 'assistant' | 'code' | 'social' | 'one-tap' | 'engagement' | 'none';

/** The routes whose cookies are the session and the engagement guest cookie. */
const ENGAGEMENT_TARGETS: ReadonlySet<string> = new Set(['engagement/events']);

/** The header the engagement API needs before it records a guest or sets the guest cookie. */
const ENGAGEMENT_CONSENT = 'engagement-consent';

/**
 * Whether the buyer accepted Personalization, from the site's own `sf-consent` cookie (HttpOnly,
 * so the page cannot fake it; a header the browser sends is never passed on).
 */
export function personalizationAccepted(cookieHeader: string | null): boolean {
  return (
    consentOf(cookieValue(cookieHeader, CONSENT_COOKIE) ?? undefined)?.personalization === true
  );
}

/** Whether this buyer agreed to quick sign-in with Google; Global Privacy Control wins here too. */
export function quickSignInAccepted(request: Request): boolean {
  if (request.headers.get('sec-gpc') === '1') return false;
  const saved = cookieValue(request.headers.get('cookie'), CONSENT_COOKIE);
  return consentOf(saved ?? undefined)?.google === true;
}

/** The header checkout reads for the campaign link a buyer came by (marketing plan PR 4.3). */
const CAMPAIGN_LINK = 'campaign-link';

/**
 * The campaign link the buyer agreed to have remembered, from the site's own cookies (HttpOnly; a
 * header the browser sends is never passed on), or null. Global Privacy Control wins here too.
 */
export function campaignLinkFor(request: Request): string | null {
  const cookies = request.headers.get('cookie');
  if (request.headers.get('sec-gpc') === '1') return null;
  if (consentOf(cookieValue(cookies, CONSENT_COOKIE) ?? undefined)?.campaigns !== true) return null;
  return rememberedLinkOf(cookieValue(cookies, CAMPAIGN_COOKIE));
}

/** Paths that carry no cookie either way: anonymous, aggregate counts (showcases phase 5). */
const COOKIELESS_TARGETS: ReadonlySet<string> = new Set([
  'engagement/showcases',
  'engagement/blocks',
  'engagement/sliders',
  'engagement/popups',
  'engagement/sign-up-steps',
  'shipping/address-search/places',
  'shipping/address-search/suburb',
]);

/** The `name=value` pairs of a Cookie header. */
function cookiePairs(header: string | null): { name: string; pair: string }[] {
  if (header === null) return [];
  return header
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((pair) => ({ name: pair.slice(0, Math.max(pair.indexOf('='), 0)).trim(), pair }));
}

/**
 * The Cookie header for the API: only the Market's session and guest-cart cookies, in the order
 * the browser sent them. A repeated name is kept repeated, so the API refuses it as it would.
 */
export function upstreamCookie(
  header: string | null,
  marketId: string,
  scope: CookieScope = 'session',
): string | null {
  const allowed = allowedNames(marketId, scope);
  const kept = cookiePairs(header)
    .filter(({ name }) => allowed.includes(name))
    .map(({ pair }) => pair);
  return kept.length === 0 ? null : kept.join('; ');
}

/** The value of one cookie of a Cookie header, or null when it is absent or repeated. */
function cookieValue(header: string | null, name: string): string | null {
  const found = cookiePairs(header).filter((entry) => entry.name === name);
  if (found.length !== 1) return null;
  const pair = found[0]?.pair ?? '';
  return pair.slice(pair.indexOf('=') + 1);
}

/** The name a Set-Cookie value sets. */
const setCookieName = (value: string): string =>
  value.slice(0, Math.max(value.indexOf('='), 0)).trim();

/** The Set-Cookie values of an answer that the browser may receive: the two names only. */
export function passedSetCookies(
  upstream: Response,
  marketId: string,
  scope: CookieScope = 'session',
): string[] {
  const names = sessionCookieNames(marketId);
  // A sign-in on the code routes sets the session cookie and clears the code cookie; the
  // behaviour route may only set or clear the engagement guest cookie (it reads the session).
  const allowed =
    scope === 'code'
      ? [names.code, names.session]
      : scope === 'engagement'
        ? [names.engagementGuest]
        : allowedNames(marketId, scope);
  return upstream.headers.getSetCookie().filter((value) => allowed.includes(setCookieName(value)));
}

/** The value a Set-Cookie stores for `name`, or null when it sets none or clears it. */
export function setCookieValue(values: readonly string[], name: string): string | null {
  for (const value of values) {
    if (setCookieName(value) !== name) continue;
    const stored =
      value
        .slice(value.indexOf('=') + 1)
        .split(';')[0]
        ?.trim() ?? '';
    return stored === '' ? null : stored;
  }
  return null;
}

export const jsonError = (status: number, code: string): Response =>
  new Response(JSON.stringify({ statusCode: status, code }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

const notFound = (): Response =>
  new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });

/**
 * Headers for a request to the API: the allowlist, the Market's two cookies, the Market of the
 * host and, with a signing key, the signed client address (ADR-0037). Throws
 * `MissingClientAddressError` when the request did not come through server.mjs.
 */
export function sessionUpstreamHeaders(
  request: Request,
  host: StorefrontHost,
  config: StorefrontApiConfig,
  nowMilliseconds: () => number = Date.now,
  scope: CookieScope = 'session',
): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const cookie = upstreamCookie(request.headers.get('cookie'), host.marketId, scope);
  if (cookie !== null) headers.set('cookie', cookie);
  // Global Privacy Control wins over the cookie bar: no consent goes with it (the API records
  // nothing under Sec-GPC: 1 either; this is the second layer).
  if (
    scope === 'engagement' &&
    request.headers.get('sec-gpc') !== '1' &&
    personalizationAccepted(request.headers.get('cookie'))
  ) {
    headers.set(ENGAGEMENT_CONSENT, 'granted');
  }
  if (scope === 'assistant') {
    // The internal preview token: only on the assistant routes, only when well shaped.
    const preview = request.headers.get(PREVIEW_HEADER);
    if (preview !== null && PREVIEW_SHAPE.test(preview)) headers.set(PREVIEW_HEADER, preview);
  }
  headers.set('x-market-id', host.marketId);
  if (config.clientAddressKey !== null) {
    headers.set(
      CLIENT_ADDRESS_HEADER,
      signForRequest({
        key: config.clientAddressKey,
        marketId: host.marketId,
        headers: request.headers,
        nowSeconds: Math.floor(nowMilliseconds() / 1000),
      }),
    );
  }
  return headers;
}

/** The request body as text, or null once more than `limit` bytes have arrived. */
async function readCapped(request: Request, limit: number): Promise<string | null> {
  if (request.body === null) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const decoder = new TextDecoder();
  return chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join('') + decoder.decode();
}

/** The most of an upstream answer the relay holds in memory: the assistant's, and every other. */
const MAX_ASSISTANT_ANSWER_BYTES = 256 * 1024;
const MAX_ANSWER_BYTES = 1024 * 1024;

/** Reads an upstream body with a hard cap; `null` when it is over. Throws on abort or timeout. */
export async function readAnswerCapped(
  response: Response,
  limit: number,
): Promise<ArrayBuffer | null> {
  if (response.body === null) return new ArrayBuffer(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out.buffer;
}

/** A path segment that could smuggle a separator, an encoding or a dot-segment past the allow-list. */
export const unsafeSegment = (segment: string): boolean =>
  segment === '' || segment === '.' || segment === '..' || /[/\\%]/.test(segment);

/**
 * Right after a sign-in, moves this browser's guest cart into the new session's cart
 * (`POST cart/merge`, the design's decision 3). Answers the Set-Cookie values to add (the cleared
 * guest cookie), or none. A failure is logged and never undoes the sign-in.
 */
export async function mergeGuestCart(
  config: StorefrontApiConfig,
  request: Request,
  host: StorefrontHost,
  signedIn: { readonly setCookies: readonly string[]; readonly body: ArrayBuffer },
  fetchImpl: typeof fetch,
  log: RelayLog,
): Promise<string[]> {
  const names = sessionCookieNames(host.marketId);
  const guest = cookieValue(request.headers.get('cookie'), names.guestCart);
  if (guest === null) return [];
  const session = setCookieValue(signedIn.setCookies, names.session);
  let csrfToken: unknown;
  try {
    csrfToken = (JSON.parse(new TextDecoder().decode(signedIn.body)) as { csrfToken?: unknown })
      .csrfToken;
  } catch {
    csrfToken = undefined;
  }
  if (session === null || typeof csrfToken !== 'string') {
    log({ msg: 'storefront.session.merge-skipped', marketId: host.marketId });
    return [];
  }
  const headers = sessionUpstreamHeaders(request, host, config);
  headers.delete('content-type');
  headers.set('accept', 'application/json');
  headers.set('cookie', `${names.session}=${session}; ${names.guestCart}=${guest}`);
  headers.set('x-csrf-token', csrfToken);
  // The relay's own request: from this site. The JSON sign-ins were checked same-origin already;
  // a Google callback arrives as a navigation from Google's page (checked by its state instead).
  headers.set('sec-fetch-site', 'same-origin');
  headers.set('origin', host.origin);
  try {
    const merged = await fetchImpl(`${config.apiBaseUrl}/cart/merge`, {
      method: 'POST',
      headers,
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(MERGE_TIMEOUT_MS),
    });
    if (!merged.ok) {
      log({
        msg: 'storefront.session.merge-refused',
        status: merged.status,
        marketId: host.marketId,
        correlationId: merged.headers.get(CORRELATION_HEADER) ?? '',
      });
      return [];
    }
    return passedSetCookies(merged, host.marketId);
  } catch {
    log({ msg: 'storefront.session.merge-failed', marketId: host.marketId });
    return [];
  }
}

/**
 * Relays one browser request to the API. `fetchImpl` is injected for tests; the route handler
 * passes the global `fetch`. With the API off (`config` null) nothing is reachable.
 */
export async function relaySession(
  config: StorefrontApiConfig | null,
  request: Request,
  path: readonly string[],
  fetchImpl: typeof fetch = fetch,
  log: RelayLog = stdoutLog,
): Promise<Response> {
  if (config === null) return jsonError(503, 'access.unavailable');
  const host = storefrontHostFor(config, request.headers.get('host'));
  if (host === undefined) return notFound();
  if (path.some(unsafeSegment)) return notFound();
  const target = path.join('/');
  // Google's start and callback are browser navigations with redirects: their own rules.
  if (isSocialTarget(request.method, path))
    return relaySocialSignIn(config, request, host, path, fetchImpl, log);
  const assistant = target === 'assistant' || target.startsWith('assistant/');
  const scope: CookieScope = assistant
    ? 'assistant'
    : CODE_TARGETS.has(target)
      ? 'code'
      : COOKIELESS_TARGETS.has(target)
        ? 'none'
        : ENGAGEMENT_TARGETS.has(target)
          ? 'engagement'
          : isOneTapTarget(target)
            ? 'one-tap'
            : 'session';
  // What is logged: the route, never the conversation id.
  const orderRead = isOrderStatusRead(request.method, path);
  const logged =
    assistant && path[1] === 'conversations'
      ? ['assistant', 'conversations', ':id', 'messages', ':n', 'feedback']
          .slice(0, path.length)
          .join('/')
      : orderRead
        ? 'orders/:id'
        : target;
  if (!isSessionPathAllowed(request.method, path)) return notFound();
  if (request.headers.has('authorization')) return jsonError(401, 'session.invalid');
  if (request.method === 'GET') {
    // A read can still set or clear the guest cookie, so another site never reaches it (Hassan,
    // PR #461 finding 2).
    if (!READ_FETCH_SITES.has(request.headers.get('sec-fetch-site')))
      return jsonError(403, 'request.csrf');
  } else {
    // Unsafe method: same-origin only, whatever the API would do with a missing header.
    if (request.headers.get('sec-fetch-site') !== 'same-origin')
      return jsonError(403, 'request.csrf');
    if (request.headers.get('origin') !== host.origin) return jsonError(403, 'request.csrf');
  }
  // Consent that was withdrawn, perhaps in another tab, counts here as well as in the page.
  if (ONE_TAP_ASKS.has(target) && !quickSignInAccepted(request))
    return jsonError(403, 'one-tap.not-allowed');
  const photoUpload = isReviewPhotoUpload(request.method, path);
  const listPhoto = isListPhotoUpload(request.method, path);
  const bodyCap = photoUpload || listPhoto ? MAX_PHOTO_BODY_BYTES : MAX_BODY_BYTES;
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > bodyCap) return jsonError(413, 'request.too-large');
  let body: string | undefined;
  if (request.method !== 'GET') {
    // Read the stream with a hard cap, so a chunked body without Content-Length is refused too.
    const read = await readCapped(request, bodyCap);
    if (read === null) return jsonError(413, 'request.too-large');
    body = read;
  }
  let outgoing: Headers;
  try {
    outgoing = sessionUpstreamHeaders(request, host, config, Date.now, scope);
  } catch (error) {
    if (!(error instanceof MissingClientAddressError)) throw error;
    log({
      msg: 'storefront.session.client-address-missing',
      method: request.method,
      path: logged,
    });
    return jsonError(503, 'access.unavailable');
  }
  const campaignLink = target === CARD_PAY_TARGET ? campaignLinkFor(request) : null;
  if (campaignLink !== null) outgoing.set(CAMPAIGN_LINK, campaignLink);
  let upstream: Response;
  try {
    const query =
      target === 'assistant/storefront'
        ? assistantQuery(request.url)
        : target === 'customers/me/followed-stores' ||
            target === 'assistant/conversations' ||
            target === 'promotions/rewards/history'
          ? myStoresQuery(request.url)
          : target === 'notifications/me/notices'
            ? noticesQuery(request.url)
            : target === 'loyalty/mine/earning'
              ? earningQuery(request.url)
              : '';
    upstream = await fetchImpl(`${config.apiBaseUrl}/${target}${query}`, {
      method: request.method,
      headers: outgoing,
      ...(body === undefined ? {} : { body }),
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(
        listPhoto
          ? LIST_PHOTO_TIMEOUT_MS
          : assistant
            ? ASSISTANT_TIMEOUT_MS
            : PAYMENT_TARGETS.has(target)
              ? PAYMENT_TIMEOUT_MS
              : photoUpload
                ? PHOTO_TIMEOUT_MS
                : ONE_TAP_ASKS.has(target)
                  ? ONE_TAP_TIMEOUT_MS
                  : target.startsWith(ADDRESS_SEARCH)
                    ? ADDRESS_SEARCH_TIMEOUT_MS
                    : RELAY_TIMEOUT_MS,
      ),
    });
  } catch {
    log({
      msg: 'storefront.session.upstream-unreachable',
      method: request.method,
      path: logged,
      marketId: host.marketId,
    });
    return target === CARD_PAY_TARGET
      ? jsonError(OUTCOME_UNKNOWN.status, OUTCOME_UNKNOWN.code)
      : jsonError(503, 'access.unavailable');
  }
  if (upstream.status >= 400) {
    log({
      msg: 'storefront.session.error-answer',
      method: request.method,
      path: logged,
      status: upstream.status,
      marketId: host.marketId,
      correlationId: upstream.headers.get(CORRELATION_HEADER) ?? '',
    });
  }
  const headers = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  // An answer that carries a buyer's cookies is never cached, whatever the API says.
  headers.set('cache-control', 'private, no-store');
  const setCookies = passedSetCookies(upstream, host.marketId, scope);
  let answer: ArrayBuffer | null = null;
  if (upstream.status !== 204) {
    try {
      answer = await readAnswerCapped(
        upstream,
        assistant ? MAX_ASSISTANT_ANSWER_BYTES : MAX_ANSWER_BYTES,
      );
    } catch {
      log({
        msg: 'storefront.session.upstream-unreachable',
        method: request.method,
        path: logged,
        marketId: host.marketId,
      });
      // The API answered Pay but its body was lost: the payment may well have gone through.
      return target === CARD_PAY_TARGET
        ? jsonError(OUTCOME_UNKNOWN.status, OUTCOME_UNKNOWN.code)
        : jsonError(503, 'access.unavailable');
    }
    if (answer === null) {
      log({
        msg: 'storefront.session.answer-too-large',
        method: request.method,
        path: logged,
        marketId: host.marketId,
      });
      return target === CARD_PAY_TARGET
        ? jsonError(OUTCOME_UNKNOWN.status, OUTCOME_UNKNOWN.code)
        : jsonError(502, 'access.unavailable');
    }
  }
  if (
    upstream.status === 200 &&
    SIGNS_IN.has(target) &&
    answer !== null &&
    (!(CODE_TARGETS.has(target) || isOneTapTarget(target)) || answerSaysSignedIn(answer))
  ) {
    setCookies.push(
      ...(await mergeGuestCart(
        config,
        request,
        host,
        { setCookies, body: answer },
        fetchImpl,
        log,
      )),
    );
  }
  for (const cookie of setCookies) headers.append('set-cookie', cookie);
  if (orderRead && upstream.status === 200 && answer !== null) {
    // Only the order's status and references cross to the browser (Hassan, PR #1487; BUG-059):
    // never the address, the lines or the payment details of the full order.
    headers.set('content-type', 'application/json');
    return new Response(orderStatusAndReferences(answer), { status: 200, headers });
  }
  return new Response(answer, { status: upstream.status, headers });
}

/** Whether an email-code or One Tap answer is `{ code: 'signed-in' }` (not `welcome-required`). */
function answerSaysSignedIn(answer: ArrayBuffer): boolean {
  try {
    const json: unknown = JSON.parse(new TextDecoder().decode(answer));
    return isPlainRecord(json) && json.code === 'signed-in';
  } catch {
    return false;
  }
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `GET orders/:id`: the confirmation page's read of the buyer's own order (BUG-044). */
function isOrderStatusRead(method: string, path: readonly string[]): boolean {
  return method === 'GET' && path.length === 2 && path[0] === 'orders' && UUID.test(path[1] ?? '');
}

const ORDER_STATUSES: ReadonlySet<unknown> = new Set(['pending-payment', 'confirmed', 'cancelled']);

/**
 * The order's answer cut down to `{ status, reference, sellerOrders: [{ sellerId, reference }] }`
 * (BUG-059: the confirmation page reads the order's number late, BUG-F13). Each field crosses only
 * when it has the shape the API writes (a known status, `MP-XXXX-XXXX`, a seller UUID with
 * `MP-XXXX-XXXX-N`); anything else is dropped, and an answer it cannot read keeps no field.
 */
function orderStatusAndReferences(answer: ArrayBuffer): string {
  try {
    const json: unknown = JSON.parse(new TextDecoder().decode(answer));
    if (!isPlainRecord(json)) return '{}';
    const out: Record<string, unknown> = {};
    if (ORDER_STATUSES.has(json.status)) out.status = json.status;
    if (isOrderReference(json.reference)) {
      out.reference = json.reference;
      const parts: { sellerId: string; reference: string }[] = [];
      for (const part of Array.isArray(json.sellerOrders) ? json.sellerOrders : []) {
        if (!isPlainRecord(part)) continue;
        const { sellerId, reference } = part;
        if (typeof sellerId === 'string' && UUID.test(sellerId) && isPartReference(reference))
          parts.push({ sellerId, reference });
      }
      out.sellerOrders = parts;
    }
    return JSON.stringify(out);
  } catch {
    return '{}';
  }
}
