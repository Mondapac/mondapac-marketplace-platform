import { isPaletteCode, type Palette, type TextSize } from '../preferences/preferences.ts';
import { forgetLanguageChoice } from '../i18n/language-choice.ts';
import { isTimeZone } from '../format/instant.ts';
import type {
  CheckoutCustomer,
  DeliveryMethod,
  CartCoupon,
  DiscountCodeAnswer,
  CartGift,
  LinePackDate,
  DiscountLine,
  FreeDelivery,
  MethodOption,
  MethodPrice,
  MethodReason,
  OpenTime,
  Money,
  PickupCode,
  SavedAddress,
  SellerDeliveryOptions,
  SellerFreeDelivery,
} from '../storefront/types.ts';
import { linePackDatesOf } from '../storefront/pack-date.ts';
import { isOrderReference, isPartReference } from './order-reference.ts';
import { pickupCodeOf } from './live-orders.ts';
import { pageLanguage } from './page-language.ts';
import { signUpOrigin } from './sign-up-origin.ts';

// The buyer's own API calls, made from the browser through the same-origin relay (`/api/...`,
// src/storefront/session-relay.ts). Only used in live mode. Bodies, passwords and tokens are never logged.

/** A refused field: its path in the body and a code, never the value. */
export interface FieldProblem {
  readonly path: string;
  readonly code: string;
}

/** How a call ended; every call maps the API's answer to one of these. */
export type ApiResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  /** The API refused the request (400, 403, 404, 422; and 409 on the deletion request): its error `code`, the fields and details. */
  | {
      readonly kind: 'invalid';
      readonly code: string;
      readonly fields: readonly FieldProblem[];
      readonly details: Readonly<Record<string, unknown>>;
    }
  | {
      readonly kind: 'throttled';
      readonly retryAfterSeconds: number | undefined;
      /** The error `code` when the API sent one that is not the plain throttle (`code.locked`, the day's limit of redemptions). */
      readonly code?: string;
    }
  /** 401: no session (for sign-in, `code` is `credentials.invalid`). */
  | { readonly kind: 'signed-out'; readonly code: string }
  | { readonly kind: 'failed' };

export interface SessionView {
  readonly email: string;
  readonly displayName: string | null;
  readonly appearance: {
    readonly palette: Palette | null;
    readonly textSize: TextSize | null;
  } | null;
}

/** The name the shop shows: the display name, else the part of the email before the "@". */
export function shownName(session: Pick<SessionView, 'email' | 'displayName'>): string {
  const name = session.displayName?.trim();
  return name ? name : (session.email.split('@')[0] ?? session.email);
}

/** The signed-in customer of the store from a session and the address book. */
export function customerOf(
  session: SessionView,
  addresses: readonly SavedAddress[],
): CheckoutCustomer {
  const fullName = shownName(session);
  return {
    firstName: fullName.split(/\s+/)[0] ?? fullName,
    fullName,
    email: session.email,
    addresses,
  };
}

/** The address fields the API takes; `region` is null where the Market's addresses have none. */
export interface AddressInput {
  readonly firstName: string;
  readonly lastName: string;
  readonly phone: string;
  readonly street: string;
  readonly line2: string | null;
  readonly suburb: string;
  readonly region: string | null;
  readonly postcode: string;
  readonly deliveryNotes: string | null;
  readonly isDefault?: boolean;
}

// The session's CSRF token, kept in this tab. The API gives a new one at sign-in and when the
// password changes.
let csrfToken: string | null = null;

/** Forgets the token (sign-out; tests). */
export function forgetCsrfToken(): void {
  csrfToken = null;
}

/** The token this tab holds now (a sign-in or a session read gave it), or null. */
export const knownCsrfToken = (): string | null => csrfToken;

/** The session's token for a write made outside this file; reads the session when none is held. */
export async function currentCsrfToken(): Promise<string | null> {
  if (csrfToken === null) await readSession();
  return csrfToken;
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export async function call<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body: object | undefined,
  read: (json: Record<string, unknown>) => T | undefined,
  guest = false,
): Promise<ApiResult<T>> {
  const result = await callOnce(method, path, body, read, guest);
  // A token from before the session rotated (a password change in another tab): read the
  // session's current token and try once more.
  if (result.kind === 'invalid' && result.code === 'request.csrf' && method !== 'GET') {
    forgetCsrfToken();
    return callOnce(method, path, body, read, guest);
  }
  return result;
}

/**
 * One write with the token the page held when the buyer pressed, and never a second try: a consent
 * must not land on another account that signed in on this browser meanwhile. The API then refuses
 * with `request.csrf`.
 */
export function callAs<T>(
  token: string,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body: object | undefined,
  read: (json: Record<string, unknown>) => T | undefined,
): Promise<ApiResult<T>> {
  return callOnce(method, path, body, read, false, token);
}

/**
 * One request. `guest`: the route also serves a buyer without a session (the cart), so a write
 * with no session goes without a token; the API then uses the guest-cart cookie.
 */
async function callOnce<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body: object | undefined,
  read: (json: Record<string, unknown>) => T | undefined,
  guest: boolean,
  token?: string,
): Promise<ApiResult<T>> {
  try {
    const headers: Record<string, string> = { accept: 'application/json' };
    // Sign-in, sign-up, "send it again" and the email confirmation are made without a session,
    // so they have no token to send.
    if (token !== undefined) {
      headers['x-csrf-token'] = token;
    } else if (method !== 'GET' && !NO_SESSION_PATHS.has(path)) {
      if (csrfToken === null) {
        // No token yet (a page opened with a session from before): read the session for it.
        const session = await readSession();
        if (session.kind !== 'ok' && !(guest && session.kind === 'signed-out')) return session;
      }
      if (csrfToken !== null) headers['x-csrf-token'] = csrfToken;
    }
    if (body !== undefined) headers['content-type'] = 'application/json';
    // A browser that knows it is offline never sends Pay: nothing can have been charged. Read
    // before sending, never after a failure (Hassan, PR #1465 R1).
    if (path === CARD_PAY_PATH && knownOffline()) return { kind: 'failed' };
    let response: Response;
    try {
      response = await fetch(`/api/${path}`, {
        method,
        credentials: 'same-origin',
        headers,
        cache: 'no-store',
        // Checkout is a document of its own: a cart change on its way must outlive this page.
        ...(method !== 'GET' && (path.startsWith('cart/') || path === `${ONE_TAP}/dismiss`)
          ? { keepalive: true }
          : {}),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      // Pay was sent and no answer came back: the card may have been charged (BUG-041), even when
      // the connection dropped while waiting.
      if (path === CARD_PAY_PATH) return OUTCOME_UNKNOWN;
      throw error;
    }
    const json: unknown = await response.json().catch(() => ({}));
    const answer = isRecord(json) ? json : {};
    if (response.ok) {
      const value = read(answer);
      // A Pay the API accepted but whose answer cannot be read is not a failed payment.
      if (value === undefined) return path === CARD_PAY_PATH ? OUTCOME_UNKNOWN : { kind: 'failed' };
      return { kind: 'ok', value };
    }
    const code = typeof answer.code === 'string' ? answer.code : '';
    const details = isRecord(answer.details) ? answer.details : {};
    if (response.status === 401) return { kind: 'signed-out', code };
    // Any server error on Pay (the API, the relay or a proxy in between) says nothing about the
    // card: it may have been charged before the error (Hassan, PR #1465 S1). Deliberately whatever
    // the code, also for refusals made before any charge: the safe side is "being confirmed".
    if (path === CARD_PAY_PATH && response.status >= 500) return OUTCOME_UNKNOWN;
    if (response.status === 429) {
      // The wait is in the details on some routes and only in `Retry-After` (seconds) on others.
      const after = details.retryAfterSeconds;
      const header = Number(response.headers.get('retry-after'));
      return {
        kind: 'throttled',
        retryAfterSeconds:
          typeof after === 'number'
            ? after
            : Number.isSafeInteger(header) && header > 0
              ? header
              : undefined,
        ...(code === 'code.locked' || code === 'loyalty.too-many-redemptions' ? { code } : {}),
      };
    }
    // A 409 is a refusal to show only for the deletion request (its blockers and states); every
    // other route keeps answering `failed` for it, as before.
    // The reviews routes also answer 409 for a closed window or a review that exists already.
    const refusals =
      path.startsWith('customers/me/deletion-requests') ||
      path.startsWith('reviews/') ||
      // Ten devices with notifications already.
      path === 'notifications/me/push/devices' ||
      // Follow limit and "this link cannot be used" are 409s the screens word.
      path.startsWith('customers/me/followed-stores') ||
      path === 'customers/me/store-invitation' ||
      // A friend's code this account cannot use.
      path === 'promotions/referral/apply' ||
      // Somebody logged in meanwhile.
      ONE_TAP_PATHS.has(path) ||
      // Points that were not turned into a reward: not enough, a limit, or other prices by now.
      path === 'loyalty/redemptions' ||
      // Store credit is locked after a change of the sign-in details: until when is shown.
      path === CREDIT_CONFIRMATION ||
      path === `${CREDIT_CONFIRMATION}/verify` ||
      // A pickup part that was collected meanwhile, or is no longer ready, has no code to renew.
      PICKUP_REGENERATE.test(path) ||
      // A part the seller made ready meanwhile, or that is already cancelled, is a refusal to word.
      PART_CANCEL.test(path)
        ? // A review photo the API refused (too large, not a picture) is a 413 or 415 to word too.
          path.startsWith('reviews/')
          ? [400, 403, 404, 409, 413, 415, 422]
          : [400, 403, 404, 409, 422]
        : // Checkout and Pay: 409 says what changed (price, delivery quote, stock), 402 a declined card.
          PAYMENT_PATHS.has(path)
          ? [400, 402, 403, 404, 409, 422]
          : [400, 403, 404, 422];
    if (refusals.includes(response.status)) {
      const fields = Array.isArray(details.fields)
        ? details.fields.flatMap((f: unknown) =>
            isRecord(f) && typeof f.path === 'string' && typeof f.code === 'string'
              ? [{ path: f.path, code: f.code }]
              : [],
          )
        : [];
      // A wait the API sent only in `Retry-After` (a second Pay while the first runs) is kept.
      const after = Number(response.headers.get('retry-after'));
      const withWait =
        PAYMENT_PATHS.has(path) &&
        details.retryAfterSeconds === undefined &&
        Number.isSafeInteger(after) &&
        after > 0
          ? { ...details, retryAfterSeconds: after }
          : details;
      return { kind: 'invalid', code, fields, details: withWait };
    }
    return { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

/** The buyer's confirmation before store credit is spent: ask for a code, then check it. */
const CREDIT_CONFIRMATION = 'identity/customer/credit-confirmation';

/** Google One Tap (guest sign-up PR 4.1c); its cookies in this browser are the proof, not a token. */
const ONE_TAP = 'identity/customer/social/google/one-tap';
const ONE_TAP_PATHS: ReadonlySet<string> = new Set([
  `${ONE_TAP}/start`,
  ONE_TAP,
  `${ONE_TAP}/confirm`,
  `${ONE_TAP}/dismiss`,
]);

/** The routes a visitor calls before having a session (the API checks their origin, not a token). */
const NO_SESSION_PATHS: ReadonlySet<string> = new Set([
  'identity/customer/sign-in',
  'identity/customer/sign-up',
  'identity/customer/verification-email',
  'identity/customer/confirm-email',
  'identity/customer/password-reset-email',
  'identity/customer/reset-password',
  'identity/customer/email-change/confirm',
  // Sign in with an emailed code: the code cookie of this browser is the proof, not a token.
  'identity/customer/email-code',
  'identity/customer/email-code/verify',
  'identity/customer/email-code/sign-up',
  // A guest searches an address too: the relay sends no cookie with these.
  'shipping/address-search/places',
  'shipping/address-search/suburb',
  ...ONE_TAP_PATHS,
]);

/** The buyer's "Get a new code" route of one pickup part. */
const PICKUP_REGENERATE = /^orders\/[0-9a-f-]{36}\/pickup\/[0-9a-f-]{36}\/regenerate$/iu;

/** The buyer's cancel route of one seller's part of an order. */
const PART_CANCEL = /^orders\/[0-9a-f-]{36}\/seller-orders\/[0-9a-f-]{36}\/cancel$/iu;

/** The route that turns the cart into an order; its refusals carry what changed. */
const PAYMENT_PATHS: ReadonlySet<string> = new Set(['orders/pay']);

/** The card Pay route: an answer lost on the way is never read as "nothing was charged". */
const CARD_PAY_PATH = 'orders/pay';

/** The code of a Pay whose outcome is not known (the relay's 504 uses it too). */
export const PAYMENT_OUTCOME_UNKNOWN = 'payment.outcome-unknown';

/** Whether the browser says it has no connection (the request was then never sent). */
const knownOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;

const OUTCOME_UNKNOWN = {
  kind: 'invalid',
  code: PAYMENT_OUTCOME_UNKNOWN,
  fields: [],
  details: {},
} as const;

export const text = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;
const orNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function takeToken(json: Record<string, unknown>): void {
  const token = text(json.csrfToken);
  if (token !== undefined) csrfToken = token;
}

const TEXT_SIZES: readonly string[] = ['auto', 'large', 'small'];

function paletteOrNull(value: unknown): Palette | null {
  return isPaletteCode(value) ? value : null;
}

/** `GET identity/customer/session`: who is signed in; also keeps the session's CSRF token. */
export function readSession(): Promise<ApiResult<SessionView>> {
  return call('GET', 'identity/customer/session', undefined, (json) => {
    const session = customerSessionOf(json);
    if (session !== undefined) takeToken(json);
    return session;
  });
}

/** The session of a `GET identity/customer/session` body, without its token; undefined for none. */
export function customerSessionOf(json: unknown): SessionView | undefined {
  if (!isRecord(json)) return undefined;
  const email = text(json.email);
  if (email === undefined) return undefined;
  const look = isRecord(json.appearance) ? json.appearance : null;
  return {
    email,
    displayName: orNull(json.displayName),
    appearance: look
      ? {
          palette: paletteOrNull(look.palette),
          textSize: TEXT_SIZES.includes(String(look.textSize)) ? (look.textSize as TextSize) : null,
        }
      : null,
  };
}

export function signIn(email: string, password: string): Promise<ApiResult<true>> {
  return call('POST', 'identity/customer/sign-in', { email, password }, (json) => {
    takeToken(json);
    return true as const;
  });
}

/** How the emailed code was sent: how long it works and when "Send it again" is allowed. */
export interface CodeSent {
  readonly expiresInSeconds: number;
  readonly resendAfterSeconds: number;
}

const seconds = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;

/** Where on the site a code is asked for: the API's closed list. The popup has its own share of codes. */
export type EmailCodeSource = 'popup' | 'cart' | 'checkout' | 'follow' | 'other';

/**
 * `POST identity/customer/email-code`: "Continue" with an email. The same answer for every address,
 * also when no code could go: the screen must not promise one.
 */
export function startEmailCode(
  email: string,
  source?: EmailCodeSource,
): Promise<ApiResult<CodeSent>> {
  const body = { email, ...(source === undefined ? {} : { source }), ...pageLanguage() };
  return call('POST', 'identity/customer/email-code', body, (json) =>
    json.code === 'email-code.sent'
      ? {
          expiresInSeconds: seconds(json.expiresInSeconds, 300),
          resendAfterSeconds: seconds(json.resendAfterSeconds, 45),
        }
      : undefined,
  );
}

/** What a correct code did: an account signed in, or a new address that needs the Welcome step. */
export type CodeVerified =
  | { readonly kind: 'signed-in' }
  | { readonly kind: 'welcome'; readonly email: string; readonly windowSeconds: number };

/** `POST identity/customer/email-code/verify`: the six digits, with this browser's code cookie. */
export function verifyEmailCode(code: string): Promise<ApiResult<CodeVerified>> {
  return call('POST', 'identity/customer/email-code/verify', { code }, (json) => {
    if (json.code === 'signed-in') {
      takeToken(json);
      return { kind: 'signed-in' } as const;
    }
    const email = text(json.email);
    if (json.code === 'welcome-required' && email !== undefined)
      return { kind: 'welcome', email, windowSeconds: seconds(json.windowSeconds, 1800) } as const;
    return undefined;
  });
}

/** `POST identity/customer/email-code/sign-up`: "Create account" on the Welcome step. */
export function signUpWithCode(
  firstName: string,
  source?: EmailCodeSource,
): Promise<ApiResult<true>> {
  return call(
    'POST',
    'identity/customer/email-code/sign-up',
    { ...(firstName === '' ? {} : { firstName }), ...signUpOrigin(source) },
    (json) => {
      if (json.code !== 'signed-in') return undefined;
      takeToken(json);
      return true as const;
    },
  );
}

/** `POST …/one-tap/start`: the nonce Google signs into its answer; it works for about ten minutes. */
export function startOneTap(): Promise<ApiResult<string>> {
  return call('POST', `${ONE_TAP}/start`, undefined, (json) =>
    json.code === 'one-tap.started' ? text(json.nonce) : undefined,
  );
}

/**
 * What Google's answer did: an account that has this Google account is logged in; `link`: an account
 * with the address, which its owner opens another way first; `confirm`: nobody yet, and there is no
 * account until {@link confirmOneTap}.
 */
export type OneTapAnswer = 'signed-in' | 'link' | 'confirm';

function oneTapAnswer(json: Record<string, unknown>): OneTapAnswer | undefined {
  if (json.code === 'signed-in') {
    takeToken(json);
    return 'signed-in';
  }
  if (json.code === 'link-required') return 'link';
  return json.code === 'confirm-needed' ? 'confirm' : undefined;
}

/** `POST …/one-tap`: Google's signed answer, as its window gave it. */
export function answerOneTap(credential: string): Promise<ApiResult<OneTapAnswer>> {
  return call('POST', ONE_TAP, { credential }, oneTapAnswer);
}

/** `POST …/one-tap/confirm`: "Create account" for the address Google confirmed. */
export function confirmOneTap(): Promise<ApiResult<OneTapAnswer>> {
  return call('POST', `${ONE_TAP}/confirm`, { ...signUpOrigin('other') }, oneTapAnswer);
}

/** `POST …/one-tap/dismiss`: "Not now"; the API forgets what waited. */
export function dismissOneTap(): Promise<ApiResult<true>> {
  return call('POST', `${ONE_TAP}/dismiss`, undefined, () => true as const);
}

/** `POST identity/customer/credit-confirmation`: a code to the buyer's own verified address. */
export function startCreditConfirmation(): Promise<ApiResult<CodeSent>> {
  return call('POST', CREDIT_CONFIRMATION, undefined, (json) =>
    json.code === 'credit-confirmation.sent'
      ? {
          expiresInSeconds: seconds(json.expiresInSeconds, 300),
          resendAfterSeconds: seconds(json.resendAfterSeconds, 45),
        }
      : undefined,
  );
}

/** `POST identity/customer/credit-confirmation/verify`: the six digits; this session only. */
export function verifyCreditConfirmation(code: string): Promise<ApiResult<true>> {
  return call('POST', `${CREDIT_CONFIRMATION}/verify`, { code }, (json) =>
    json.code === 'credit-confirmed' ? (true as const) : undefined,
  );
}

/** `PUT customers/me/email-preferences`: marketing consent given on the Welcome step (source `sign-up`). */
export function giveMarketingConsent(): Promise<ApiResult<true>> {
  return call(
    'PUT',
    'customers/me/email-preferences',
    { marketing: true, source: 'sign-up' },
    () => true as const,
  );
}

/** The kinds of marketing email a buyer chooses between (the API's `EMAIL_KINDS`), in page order. */
export const EMAIL_KINDS = ['offers', 'news', 'cart-reminders', 'review-requests'] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];

/** The version of the words beside the switches per kind, sent as part of the proof of consent. */
export const EMAIL_KINDS_WORDING = 'kinds-1';

export interface EmailChoices {
  /** Whether the customer agreed to any marketing email. */
  readonly marketing: boolean;
  /** The choice per kind; null where the Market offers one choice for all. */
  readonly kinds: Readonly<Record<EmailKind, boolean>> | null;
}

function emailChoicesOf(json: Record<string, unknown>): EmailChoices | undefined {
  const { marketing, kinds } = json;
  if (typeof marketing !== 'boolean') return undefined;
  if (kinds === undefined || kinds === null) return { marketing, kinds: null };
  if (typeof kinds !== 'object') return undefined;
  const held = kinds as Readonly<Record<string, unknown>>;
  // A kind the API does not name is off: a switch never shows a consent the API does not hold.
  return {
    marketing,
    kinds: Object.fromEntries(EMAIL_KINDS.map((kind) => [kind, held[kind] === true])) as Record<
      EmailKind,
      boolean
    >,
  };
}

/** `GET customers/me/email-preferences`: the marketing email the customer agreed to. */
export function readEmailChoices(): Promise<ApiResult<EmailChoices>> {
  return call('GET', 'customers/me/email-preferences', undefined, emailChoicesOf);
}

/**
 * `PUT customers/me/email-preferences`: gives or withdraws the consent in Settings (source
 * `account`), for all marketing email or for one kind only (the others stay as the API holds
 * them). The answer is what the API holds after the save.
 */
export function saveEmailChoice(
  change: { readonly marketing: boolean } | { readonly kind: EmailKind; readonly on: boolean },
): Promise<ApiResult<EmailChoices>> {
  return call(
    'PUT',
    'customers/me/email-preferences',
    'marketing' in change
      ? { marketing: change.marketing, source: 'account' }
      : {
          kinds: { [change.kind]: change.on },
          wording: EMAIL_KINDS_WORDING,
          source: 'account',
        },
    emailChoicesOf,
  );
}

/** The Market's password length rule, for the Create account form (`GET identity/customer/password-rules`). */
export interface PasswordRules {
  readonly minLength: number;
  readonly maxLength: number;
}

const wholeAbove0 = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;

export function readPasswordRules(): Promise<ApiResult<PasswordRules>> {
  return call('GET', 'identity/customer/password-rules', undefined, (json) => {
    const minLength = wholeAbove0(json.minLength);
    const maxLength = wholeAbove0(json.maxLength);
    if (minLength === undefined || maxLength === undefined || maxLength < minLength)
      return undefined;
    return { minLength, maxLength };
  });
}

/**
 * `GET identity/customer/social/providers`: the providers the Market offers: switched on by an
 * admin, with their keys on the server. Empty, or any failure, shows no provider button.
 */
export async function readSignInProviders(): Promise<readonly string[]> {
  const result = await call('GET', 'identity/customer/social/providers', undefined, (json) =>
    Array.isArray(json.providers)
      ? json.providers.filter((value): value is string => typeof value === 'string')
      : undefined,
  );
  return result.kind === 'ok' ? result.value : [];
}

/**
 * Creates a customer account (`POST identity/customer/sign-up`, email and password only, `ux.md`
 * A2). The answer is the same whether or not the address has an account: the mail differs.
 */
export function signUp(
  email: string,
  password: string,
  source?: EmailCodeSource,
): Promise<ApiResult<true>> {
  return call(
    'POST',
    'identity/customer/sign-up',
    { email, password, ...signUpOrigin(source), ...pageLanguage() },
    (json) => (json.code === 'sign-up.accepted' ? (true as const) : undefined),
  );
}

/** "Send it again" (`POST identity/customer/verification-email`): one answer for every address. */
export function resendVerification(email: string): Promise<ApiResult<true>> {
  const body = { email, ...pageLanguage() };
  return call('POST', 'identity/customer/verification-email', body, () => true as const);
}

/**
 * Forgot password (`POST identity/customer/password-reset-email`, `ux.md` F3 step 1): one answer
 * for every address, whether or not it has an account (AC 21). Only an active account with a
 * confirmed email gets the mail, with a link valid for 60 minutes that replaces any earlier one.
 */
export function requestPasswordReset(email: string): Promise<ApiResult<true>> {
  const body = { email, ...pageLanguage() };
  return call('POST', 'identity/customer/password-reset-email', body, (json) =>
    json.code === 'password-reset.accepted' ? (true as const) : undefined,
  );
}

/**
 * Chooses a new password with the mailed reset link's token (`POST identity/customer/reset-password`,
 * `ux.md` F3 steps 3 and 4). The link works once; on success every session of the account ends and
 * no session is opened: the customer logs in with the new password.
 */
export function resetPassword(token: string, password: string): Promise<ApiResult<true>> {
  return call('POST', 'identity/customer/reset-password', { token, password }, (json) =>
    json.code === 'password-changed' ? (true as const) : undefined,
  );
}

/**
 * Confirms a new sign-in email support asked for (`POST identity/customer/email-change/confirm`),
 * with the token of the link mailed to the new address and the account's password. On success the
 * sign-in email is swapped and every session of the account ends; no session is opened.
 */
export function confirmEmailChange(token: string, password: string): Promise<ApiResult<true>> {
  return call('POST', 'identity/customer/email-change/confirm', { token, password }, (json) =>
    json.code === 'email-change.confirmed' ? (true as const) : undefined,
  );
}

/**
 * Confirms the email with the mailed link's token and the account's password
 * (`POST identity/customer/confirm-email`); on success the session starts, as at sign-in.
 */
export function confirmEmail(token: string, password: string): Promise<ApiResult<true>> {
  return call('POST', 'identity/customer/confirm-email', { token, password }, (json) => {
    takeToken(json);
    return true as const;
  });
}

export async function signOut(): Promise<ApiResult<true>> {
  const result = await call('POST', 'identity/customer/sign-out', undefined, () => true as const);
  forgetCsrfToken();
  return result;
}

export function saveDisplayName(displayName: string): Promise<ApiResult<true>> {
  return call(
    'PUT',
    'identity/customer/profile/display-name',
    { displayName },
    () => true as const,
  );
}

export function saveAppearance(look: {
  readonly palette: Palette | null;
  readonly textSize: TextSize | null;
}): Promise<ApiResult<true>> {
  return call('PUT', 'identity/customer/profile/appearance', look, () => true as const);
}

/**
 * Keeps the buyer's language on the profile (`null`: no choice, which reads as English). A language
 * picked in this browser before signing in is forgotten: the account's choice replaces it.
 */
export async function saveLanguage(locale: string | null): Promise<ApiResult<true>> {
  const result = await call(
    'PUT',
    'identity/customer/profile/language',
    { locale },
    () => true as const,
  );
  if (result.kind === 'ok') forgetLanguageChoice();
  return result;
}

/** Changes the password; the API answers with the session's new CSRF token, which is kept. */
export function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<ApiResult<true>> {
  return call(
    'POST',
    'identity/customer/change-password',
    { currentPassword, newPassword },
    (json) => {
      takeToken(json);
      return true as const;
    },
  );
}

function addressOf(json: unknown): SavedAddress | undefined {
  if (!isRecord(json)) return undefined;
  const id = text(json.id);
  const firstName = text(json.recipientFirstName);
  const lastName = text(json.recipientLastName);
  const street = text(json.line1);
  const suburb = text(json.suburb);
  const postcode = text(json.postcode);
  const phone = text(json.phone);
  if (
    id === undefined ||
    firstName === undefined ||
    lastName === undefined ||
    street === undefined ||
    suburb === undefined ||
    postcode === undefined ||
    phone === undefined
  )
    return undefined;
  return {
    id,
    firstName,
    lastName,
    street,
    line2: orNull(json.line2),
    suburb,
    region: orNull(json.region),
    postcode,
    phone,
    deliveryNotes: orNull(json.deliveryNotes),
    isDefault: json.isDefault === true,
  };
}

/** The address book of a `GET customers/me/addresses` body; undefined for anything else. */
export const savedAddressesOf = (json: unknown): readonly SavedAddress[] | undefined =>
  isRecord(json) ? bookOf(json) : undefined;

function bookOf(json: Record<string, unknown>): readonly SavedAddress[] | undefined {
  if (!Array.isArray(json.addresses)) return undefined;
  const book = json.addresses.map(addressOf);
  return book.every((a): a is SavedAddress => a !== undefined) ? book : undefined;
}

function addressBody(input: AddressInput): Record<string, unknown> {
  return {
    recipientFirstName: input.firstName,
    recipientLastName: input.lastName,
    phone: input.phone,
    line1: input.street,
    ...(input.line2 === null ? {} : { line2: input.line2 }),
    suburb: input.suburb,
    ...(input.region === null ? {} : { region: input.region }),
    postcode: input.postcode,
    ...(input.deliveryNotes === null ? {} : { deliveryNotes: input.deliveryNotes }),
    ...(input.isDefault === undefined ? {} : { isDefault: input.isDefault }),
  };
}

export function listAddresses(): Promise<ApiResult<readonly SavedAddress[]>> {
  return call('GET', 'customers/me/addresses', undefined, bookOf);
}

export function createAddress(input: AddressInput): Promise<ApiResult<SavedAddress>> {
  return call('POST', 'customers/me/addresses', addressBody(input), addressOf);
}

export function updateAddress(id: string, input: AddressInput): Promise<ApiResult<SavedAddress>> {
  return call('PUT', `customers/me/addresses/${id}`, addressBody(input), addressOf);
}

export function deleteAddress(id: string): Promise<ApiResult<true>> {
  return call('DELETE', `customers/me/addresses/${id}`, undefined, () => true as const);
}

/** Makes an address the default; answers the whole book. */
export function makeDefaultAddress(id: string): Promise<ApiResult<readonly SavedAddress[]>> {
  return call('POST', `customers/me/addresses/${id}/default`, undefined, bookOf);
}

// The delivery options of the basket for a saved address (`POST orders/delivery-quotes`). The
// server asks the couriers and stores each quote; the browser only shows the answer and sends the
// quote id back at checkout. A saved address is the only stop that is ever quoted.

const METHODS: readonly DeliveryMethod[] = ['pickup', 'instant', 'same_day', 'scheduled'];
const REASONS: readonly MethodReason[] = [
  'seller-unsupported',
  'past-cut-off',
  'no-pickup-address',
];
const DIGITS = /^[0-9]{1,15}$/u;
const CURRENCY = /^[A-Z]{3}$/u;
const CLOCK = /^([01][0-9]|2[0-3]):[0-5][0-9]$/u;

function moneyOf(json: unknown): Money | undefined {
  if (!isRecord(json)) return undefined;
  const { amount, currency } = json;
  if (typeof amount !== 'string' || !DIGITS.test(amount)) return undefined;
  if (typeof currency !== 'string' || !CURRENCY.test(currency)) return undefined;
  return { amount: Number(amount), currency };
}

function priceOf(json: unknown): MethodPrice | null | undefined {
  if (json === null) return null;
  if (!isRecord(json)) return undefined;
  const { state } = json;
  if (state === 'free' || state === 'no-fleet' || state === 'failed') return { state };
  if (state !== 'quoted') return undefined;
  const total = moneyOf(json.total);
  const tax = moneyOf(json.tax);
  const quoteId = text(json.quoteId);
  const validUntil = text(json.validUntil);
  const eta = json.etaMinutes;
  if (total === undefined || tax === undefined || quoteId === undefined) return undefined;
  if (validUntil === undefined || Number.isNaN(Date.parse(validUntil))) return undefined;
  if (eta !== null && eta !== undefined && !Number.isSafeInteger(eta)) return undefined;
  return {
    state,
    quoteId,
    total,
    tax,
    etaMinutes: typeof eta === 'number' ? eta : null,
    validUntil,
  };
}

function optionOf(json: unknown): MethodOption | undefined {
  if (!isRecord(json)) return undefined;
  const method = METHODS.find((m) => m === json.method);
  const price = priceOf(json.price);
  if (method === undefined || typeof json.available !== 'boolean' || price === undefined)
    return undefined;
  const reason = json.reason === null ? null : REASONS.find((r) => r === json.reason);
  if (reason === undefined) return undefined;
  return { method, available: json.available, reason, price };
}

/** The open times of an answer; an API before PR 1.2 of the store hours sends none: no limit. */
function openTimesOf(json: unknown): readonly OpenTime[] | null | undefined {
  if (json === null || json === undefined) return null;
  if (!Array.isArray(json)) return undefined;
  const times: OpenTime[] = [];
  for (const time of json as unknown[]) {
    if (!isRecord(time)) return undefined;
    const start = text(time.start);
    const end = text(time.end);
    if (start === undefined || Number.isNaN(Date.parse(start))) return undefined;
    if (end === undefined || Number.isNaN(Date.parse(end))) return undefined;
    times.push({ start, end });
  }
  return times;
}

function optionsOf(
  json: Record<string, unknown>,
): Record<string, SellerDeliveryOptions> | undefined {
  if (!Array.isArray(json.sellers)) return undefined;
  const found: Record<string, SellerDeliveryOptions> = Object.create(null) as Record<
    string,
    SellerDeliveryOptions
  >;
  for (const seller of json.sellers as unknown[]) {
    if (!isRecord(seller)) return undefined;
    const id = text(seller.sellerId);
    const zone = text(seller.zone);
    const cutoff = text(seller.sameDayCutoff);
    const days = seller.scheduledDaysAhead;
    const minutes = seller.scheduledWindowMinutes;
    const pickup = seller.pickupPostcode;
    const earliest = seller.earliestWindowStart ?? null;
    const openTimes = openTimesOf(seller.scheduledOpenTimes);
    const collectFrom = seller.collectFrom ?? null;
    if (
      id === undefined ||
      zone === undefined ||
      cutoff === undefined ||
      !CLOCK.test(cutoff) ||
      typeof days !== 'number' ||
      !Number.isSafeInteger(days) ||
      typeof minutes !== 'number' ||
      !Number.isSafeInteger(minutes) ||
      minutes <= 0 ||
      !(pickup === null || typeof pickup === 'string') ||
      !(
        earliest === null ||
        (typeof earliest === 'string' && !Number.isNaN(Date.parse(earliest)))
      ) ||
      openTimes === undefined ||
      !(
        collectFrom === null ||
        (typeof collectFrom === 'string' && !Number.isNaN(Date.parse(collectFrom)))
      ) ||
      !Array.isArray(seller.methods)
    )
      return undefined;
    const methods = (seller.methods as unknown[]).map(optionOf);
    if (!methods.every((m): m is MethodOption => m !== undefined)) return undefined;
    found[id] = {
      zone,
      sameDayCutoff: cutoff,
      scheduledDaysAhead: days,
      scheduledWindowMinutes: minutes,
      pickupPostcode: pickup,
      earliestWindowStart: earliest,
      scheduledOpenTimes: openTimes,
      collectFrom,
      methods,
    };
  }
  return found;
}

/**
 * `POST orders/{orderId}/pickup/{sellerId}/regenerate`: a new pickup code for one ready pickup part
 * of the buyer's own order. The old code stops working and a lock is lifted. SECRET: never logged.
 */
export function regeneratePickupCode(
  orderId: string,
  sellerId: string,
): Promise<ApiResult<PickupCode>> {
  return call(
    'POST',
    `orders/${encodeURIComponent(orderId)}/pickup/${encodeURIComponent(sellerId)}/regenerate`,
    {},
    (json) => {
      const found = pickupCodeOf(json);
      return found !== null && found.sellerId === sellerId.toLowerCase() ? found.pickup : undefined;
    },
  );
}

/**
 * `POST orders/{orderId}/seller-orders/{sellerOrderId}/cancel`: the buyer cancels one seller's part
 * of their own order, free, until the seller marks it ready. The API refunds it in full. A refusal
 * says why (`ordering.cancel-too-late`, `ordering.seller-order-cancelled`, `ordering.refund-disabled`,
 * and the refund ones).
 */
export function cancelSellerOrderPart(
  orderId: string,
  sellerOrderId: string,
): Promise<ApiResult<true>> {
  return call(
    'POST',
    `orders/${encodeURIComponent(orderId)}/seller-orders/${encodeURIComponent(sellerOrderId)}/cancel`,
    {},
    () => true as const,
  );
}

/** `POST orders/delivery-quotes`: every seller's methods and prices for a saved address. */
export function readDeliveryOptions(
  addressId: string,
): Promise<ApiResult<Readonly<Record<string, SellerDeliveryOptions>>>> {
  return call('POST', 'orders/delivery-quotes', { addressId }, optionsOf);
}

// The cart (guest or account) and the account's saved list. The bodies are mapped by
// src/cart/live-cart.ts; here they are passed on as they came.

const body = (json: Record<string, unknown>): Record<string, unknown> => json;

/** `GET cart`: the buyer's cart, the account's or this browser's guest cart. */
export function readCart(): Promise<ApiResult<Record<string, unknown>>> {
  return call('GET', 'cart', undefined, body, true);
}

/** `POST cart/items`: adds units of a sell unit (to its line when there is one). */
export function addCartItem(
  offerId: string,
  variantId: string,
  quantity: number,
): Promise<ApiResult<true>> {
  return call('POST', 'cart/items', { offerId, variantId, quantity }, () => true as const, true);
}

/** `PUT cart/items/:lineId`: sets a line's quantity (1 or more). */
export function setCartLineQuantity(lineId: string, quantity: number): Promise<ApiResult<true>> {
  return call('PUT', `cart/items/${lineId}`, { quantity }, () => true as const, true);
}

/** `DELETE cart/items/:lineId`. */
export function removeCartLine(lineId: string): Promise<ApiResult<true>> {
  return call('DELETE', `cart/items/${lineId}`, undefined, () => true as const, true);
}

/** `GET cart/saved`: the signed-in customer's saved list. */
export function readSaved(): Promise<ApiResult<Record<string, unknown>>> {
  return call('GET', 'cart/saved', undefined, body);
}

/** `POST cart/saved`: moves a line of the account's cart to the saved list. */
export function saveCartLine(lineId: string): Promise<ApiResult<true>> {
  return call('POST', 'cart/saved', { lineId }, () => true as const);
}

/** `POST cart/saved/:savedId/move-to-cart`: one of the saved item goes back to the cart. */
export function moveSavedToCart(savedId: string): Promise<ApiResult<true>> {
  return call('POST', `cart/saved/${savedId}/move-to-cart`, undefined, () => true as const);
}

/** `DELETE cart/saved/:savedId`. */
export function removeSavedItem(savedId: string): Promise<ApiResult<true>> {
  return call('DELETE', `cart/saved/${savedId}`, undefined, () => true as const);
}

// Account deletion (customers package 5a and 5b). The buyer site only shows these answers; every
// rule (the setting, the blockers, the waiting period) is the API's.

/** `GET customers/me/account-deletion`: the Market's switch and the wait of a request. */
export interface DeletionAvailability {
  readonly canDeleteAccount: boolean;
  readonly waitingPeriodDays: number;
}

/** The buyer's open deletion request: `pending` can be cancelled, `executing` cannot. */
export interface DeletionRequest {
  readonly status: 'pending' | 'executing';
  /** When the account will be erased (a UTC instant). */
  readonly scheduledFor: string;
  readonly waitingPeriodDays: number;
}

/** What stops a deletion until it is settled; `count` is given for orders and refunds. */
export interface DeletionBlocker {
  readonly code: 'open-orders' | 'pending-refunds' | 'wallet-balance';
  readonly count: number | null;
}

export function readDeletionAvailability(): Promise<ApiResult<DeletionAvailability>> {
  return call('GET', 'customers/me/account-deletion', undefined, (json) => {
    const days = json.waitingPeriodDays;
    if (typeof json.canDeleteAccount !== 'boolean') return undefined;
    if (typeof days !== 'number' || !Number.isSafeInteger(days) || days < 1) return undefined;
    return { canDeleteAccount: json.canDeleteAccount, waitingPeriodDays: days };
  });
}

function deletionRequestOf(json: Record<string, unknown>): DeletionRequest | undefined {
  const status = json.status;
  const when = text(json.scheduledFor);
  const days = json.waitingPeriodDays;
  if (status !== 'pending' && status !== 'executing') return undefined;
  if (when === undefined || Number.isNaN(Date.parse(when))) return undefined;
  if (typeof days !== 'number' || !Number.isSafeInteger(days)) return undefined;
  return { status, scheduledFor: when, waitingPeriodDays: days };
}

/** `GET customers/me/deletion-requests/current`: 404 (`invalid`) when there is no open request. */
export function readDeletionRequest(): Promise<ApiResult<DeletionRequest>> {
  return call('GET', 'customers/me/deletion-requests/current', undefined, deletionRequestOf);
}

/** `POST customers/me/deletion-requests`: the buyer confirms; the request starts to wait. */
export function requestDeletion(): Promise<ApiResult<DeletionRequest>> {
  return call('POST', 'customers/me/deletion-requests', { confirm: true }, deletionRequestOf);
}

/** `DELETE customers/me/deletion-requests/current`: 204 while the request is still pending. */
export function cancelDeletion(): Promise<ApiResult<true>> {
  return call('DELETE', 'customers/me/deletion-requests/current', undefined, () => true as const);
}

/** The blockers of a 409 `customers.account-deletion-blocked`, in the order the API gave them. */
export function blockersOf(details: Readonly<Record<string, unknown>>): readonly DeletionBlocker[] {
  if (!Array.isArray(details.blockers)) return [];
  return details.blockers.flatMap((item: unknown): DeletionBlocker[] => {
    if (!isRecord(item)) return [];
    const code = item.code;
    if (code !== 'open-orders' && code !== 'pending-refunds' && code !== 'wallet-balance')
      return [];
    const count = item.count;
    return [{ code, count: typeof count === 'number' ? count : null }];
  });
}

// Pay (`POST orders/pay`). The body names the saved address, the delivery picks with the stored
// quote ids, the notes and the code; never a price. It also sends the total the buyer saw, which
// the server only compares with its own.

/** The order fields Pay takes. */
export interface OrderRequestBody {
  readonly addressId: string;
  readonly deliveryMethods: Readonly<
    Record<
      string,
      {
        readonly method: DeliveryMethod;
        readonly quoteId?: string;
        readonly windowStart?: string;
        readonly windowEnd?: string;
      }
    >
  >;
  readonly sellerNotes?: Readonly<Record<string, string>>;
  readonly code?: string;
}

/** What `orders/pay` answered: the card holds the money, or the bank asks the buyer to confirm. */
export interface CardPaymentStarted {
  readonly orderId: string;
  readonly status: 'authorised' | 'requires-action';
  /** Only for requires-action; a secret of this page: never stored or logged. */
  readonly clientSecret: string | null;
}

const ORDER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function cardPaymentOf(json: Record<string, unknown>): CardPaymentStarted | undefined {
  const { orderId, status, clientSecret } = json;
  if (typeof orderId !== 'string' || !ORDER_ID.test(orderId)) return undefined;
  if (status === 'authorised') return { orderId, status, clientSecret: null };
  if (status === 'requires-action' && typeof clientSecret === 'string' && clientSecret !== '')
    return { orderId, status, clientSecret };
  return undefined;
}

/**
 * `POST orders/pay`: the order with the Payment Element's confirmation token (manual capture).
 * `credit` is the store credit the buyer saw this order use: the server compares it with its own
 * and the card pays the rest. No token is sent when the credit pays the whole order.
 */
export function payByCard(
  order: OrderRequestBody,
  confirmationToken: string | null,
  expectedTotal: Money,
  credit: Money | null = null,
): Promise<ApiResult<CardPaymentStarted>> {
  // Minor units only: a fraction would reach the API as a malformed total.
  if (
    [expectedTotal, ...(credit === null ? [] : [credit])].some(
      ({ amount }) => !Number.isSafeInteger(amount) || amount < 0,
    )
  )
    return Promise.resolve({ kind: 'failed' });
  return call(
    'POST',
    'orders/pay',
    {
      ...order,
      ...(confirmationToken === null ? {} : { confirmationToken }),
      expectedTotal: { amount: String(expectedTotal.amount), currency: expectedTotal.currency },
      ...(credit === null
        ? {}
        : {
            useCredit: true,
            expectedCredit: { amount: String(credit.amount), currency: credit.currency },
          }),
    },
    cardPaymentOf,
  );
}

/**
 * What Pay would charge now (`POST orders/summary`, BUG-054): the server prices the cart as Pay
 * does, discounts and delivery included, and reserves nothing. `total` goes back as Pay's
 * expected total; the page shows these figures, never ones it worked out itself.
 */
export interface CheckoutSummary {
  /**
   * How far the goods are from free delivery, as the server says (null: nothing to show). The page
   * never works the amounts out itself.
   */
  readonly freeDelivery: FreeDelivery | null;
  /**
   * The per-seller mode: each delivering seller against its own threshold (null: the whole-cart
   * mode, or nothing to show). Never both this and `freeDelivery`.
   */
  readonly sellerFreeDelivery: readonly SellerFreeDelivery[] | null;
  readonly items: Money;
  /** Off the goods and off the delivery. */
  readonly discount: Money;
  /** Each discount that makes up `discount`; empty when the server did not name them all. */
  readonly discountLines: readonly DiscountLine[];
  /** The gifts of the stores in the cart, at most one each. */
  readonly gifts: readonly CartGift[];
  /** The lines with units of a near-expiry sale, with the date on their pack. */
  readonly packDates: readonly LinePackDate[];
  /** What became of the code that was sent; null without one. */
  readonly code: DiscountCodeAnswer | null;
  /** Discount codes can work in this Market now: the code box shows only then. */
  readonly codesOn: boolean;
  /** This buyer's coupons against this cart, in the order to show them; empty when not read. */
  readonly coupons: readonly CartCoupon[];
  readonly delivery: Money;
  /** All the tax of the order. */
  readonly tax: Money;
  readonly total: Money;
  /** Paying with store credit; null while this buyer cannot (and in the cart's own summary). */
  readonly credit: CheckoutCredit | null;
}

/** What store credit could do for this order, as the server says. */
export interface CheckoutCredit {
  /** What the buyer can spend now. */
  readonly available: Money;
  /** What this order would use: goes back with Pay as the expected credit. */
  readonly usable: Money;
  /** What the card pays then; zero when the credit pays the whole order. */
  readonly cardAmount: Money;
  /** Set aside for the buyer's orders that are not paid yet. */
  readonly held: Money;
  /** Pay would ask for the emailed code first. */
  readonly needsConfirmation: boolean;
  /** The sign-in details changed lately: credit works again from this instant. */
  readonly lockedUntil: string | null;
}

/** The credit of a summary; null for none, or for figures that do not add up to `total`. */
function checkoutCreditOf(value: unknown, total: Money): CheckoutCredit | null {
  if (!isRecord(value)) return null;
  const available = moneyOf(value.available);
  const usable = moneyOf(value.usable);
  const cardAmount = moneyOf(value.cardAmount);
  const held = moneyOf(value.held);
  if (!available || !usable || !cardAmount || !held) return null;
  if ([available, usable, cardAmount, held].some((m) => m.currency !== total.currency)) return null;
  if (usable.amount > available.amount) return null;
  if (usable.amount + cardAmount.amount !== total.amount) return null;
  const { lockedUntil } = value;
  if (lockedUntil !== null && (typeof lockedUntil !== 'string' || !isInstant(lockedUntil)))
    return null;
  // Anything but a plain "not needed" asks: Pay would refuse without the code anyway.
  const needsConfirmation = value.confirmation !== 'not-needed';
  return { available, usable, cardAmount, held, needsConfirmation, lockedUntil };
}

/** Whether a text is an instant this page can show. */
export const isInstant = (value: string): boolean => !Number.isNaN(Date.parse(value));

/** The server's free-delivery progress; null for none or for an answer that is not one. */
function freeDeliveryOf(value: unknown): FreeDelivery | null {
  if (typeof value !== 'object' || value === null) return null;
  const { threshold, remaining, reached } = value as Record<string, unknown>;
  const limit = moneyOf(threshold);
  const left = moneyOf(remaining);
  if (!limit || !left || typeof reached !== 'boolean') return null;
  if (limit.currency !== left.currency || limit.amount <= 0 || left.amount > limit.amount)
    return null;
  return { threshold: limit, remaining: left, reached };
}

/**
 * The server's per-seller progress in `currency`; null for none. An entry that is not one, or in
 * another currency, is left out (the card is a hint, never worth refusing the summary for).
 */
function sellerFreeDeliveryOf(value: unknown, currency: string): SellerFreeDelivery[] | null {
  if (!Array.isArray(value)) return null;
  const out: SellerFreeDelivery[] = [];
  const seen = new Set<string>();
  for (const entry of value as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { sellerId } = entry as Record<string, unknown>;
    const progress = freeDeliveryOf(entry);
    if (typeof sellerId !== 'string' || sellerId === '' || seen.has(sellerId)) continue;
    if (progress === null || progress.threshold.currency !== currency) continue;
    seen.add(sellerId);
    out.push({ sellerId, ...progress });
  }
  return out.length === 0 ? null : out;
}

const DISCOUNT_KINDS: ReadonlySet<unknown> = new Set<DiscountLine['kind']>([
  'code',
  'first-order',
  'gift',
  'offer',
  'delivery',
]);

/**
 * The discounts by name, in `discount`'s currency. Lines that do not add up to the discount are not
 * shown at all: the summary then keeps its one line with the whole amount.
 */
function discountLinesOf(value: unknown, discount: Money): readonly DiscountLine[] {
  if (!Array.isArray(value)) return [];
  const lines = (value as unknown[]).flatMap((entry): DiscountLine[] => {
    if (!isRecord(entry) || !DISCOUNT_KINDS.has(entry.kind)) return [];
    const amount = moneyOf(entry.amount);
    if (!amount || amount.currency !== discount.currency) return [];
    return [
      {
        kind: entry.kind as DiscountLine['kind'],
        sellerId: typeof entry.sellerId === 'string' ? entry.sellerId : null,
        amount,
      },
    ];
  });
  return lines.reduce((sum, line) => sum + line.amount.amount, 0) === discount.amount ? lines : [];
}

const GIFT_STATES: ReadonlySet<unknown> = new Set<CartGift['state']>([
  'given',
  'earned',
  'spend-more',
]);

/** The gifts; an entry that is not one is left out (a hint, never worth refusing the summary for). */
function giftsOf(value: unknown, currency: string): readonly CartGift[] {
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).flatMap((entry): CartGift[] => {
    if (!isRecord(entry) || !GIFT_STATES.has(entry.state)) return [];
    const { sellerId, productId, productName, units } = entry;
    const remaining = moneyOf(entry.remaining) ?? null;
    if (typeof sellerId !== 'string' || typeof productId !== 'string') return [];
    if (typeof productName !== 'string' || productName === '') return [];
    if (typeof units !== 'number' || !Number.isInteger(units) || units < 1) return [];
    if (entry.state === 'spend-more' && remaining?.currency !== currency) return [];
    const maxPrice = moneyOf(entry.maxPrice);
    if (maxPrice?.currency !== currency) return [];
    const state = entry.state as CartGift['state'];
    const selectedGoods = entry.selectedGoods === true;
    return [{ sellerId, productId, productName, state, units, remaining, maxPrice, selectedGoods }];
  });
}

const CODE_REFUSALS: ReadonlySet<unknown> = new Set([
  'ended',
  'own-limit-reached',
  'no-saving',
  'delivery-not-chosen',
  'too-many-attempts',
]);

/** The server's answer to the code; a refusal this page does not know is the general one. */
function codeAnswerOf(value: unknown): DiscountCodeAnswer | null {
  if (!isRecord(value)) return null;
  if (value.status === 'applied') return { status: 'applied' };
  if (value.status !== 'refused') return null;
  const remaining = moneyOf(value.remaining);
  if (value.reason === 'minimum-spend' && remaining)
    return { status: 'refused', reason: 'minimum-spend', remaining };
  return {
    status: 'refused',
    reason: CODE_REFUSALS.has(value.reason)
      ? (value.reason as
          'ended' | 'own-limit-reached' | 'no-saving' | 'delivery-not-chosen' | 'too-many-attempts')
      : 'not-usable',
  };
}

const COUPON_REFUSALS: ReadonlySet<unknown> = new Set([
  'ended',
  'own-limit-reached',
  'no-saving',
  'delivery-not-chosen',
  'held',
]);

function couponRewardOf(value: unknown): CartCoupon['reward'] | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'fixed') {
    const amount = moneyOf(value.amount);
    return amount ? { kind: 'fixed', amount } : null;
  }
  if (value.kind === 'free-delivery') return { kind: 'free-delivery' };
  const { bps } = value;
  return value.kind === 'percent' && typeof bps === 'number' && bps > 0 && bps <= 10_000
    ? { kind: 'percent', percent: bps / 100 }
    : null;
}

/** The coupons in the server's order; an entry this page cannot read is left out. */
function couponsOf(value: unknown): readonly CartCoupon[] {
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).flatMap((entry): CartCoupon[] => {
    if (!isRecord(entry) || typeof entry.use !== 'string' || !isTimeZone(entry.timeZone)) return [];
    const reward = couponRewardOf(entry.reward);
    if (reward === null) return [];
    const { endsAt, reason } = entry;
    const saving = moneyOf(entry.saving);
    const remaining = moneyOf(entry.remaining);
    return [
      {
        use: entry.use,
        code: typeof entry.code === 'string' ? entry.code : null,
        reward,
        cap: moneyOf(entry.cap) ?? null,
        endsAt: typeof endsAt === 'string' && !Number.isNaN(Date.parse(endsAt)) ? endsAt : null,
        timeZone: entry.timeZone,
        limitedItems: entry.limitedItems === true,
        outcome: saving
          ? { status: 'usable', saving }
          : reason === 'minimum-spend' && remaining
            ? { status: 'refused', reason, remaining }
            : {
                status: 'refused',
                reason: COUPON_REFUSALS.has(reason)
                  ? (reason as
                      'ended' | 'own-limit-reached' | 'no-saving' | 'delivery-not-chosen' | 'held')
                  : 'not-usable',
              },
      },
    ];
  });
}

function checkoutSummaryOf(json: Record<string, unknown>): CheckoutSummary | undefined {
  const items = moneyOf(json.items);
  const itemDiscount = moneyOf(json.itemDiscount);
  const delivery = moneyOf(json.delivery);
  const deliveryDiscount = moneyOf(json.deliveryDiscount);
  const tax = moneyOf(json.tax);
  const total = moneyOf(json.total);
  if (!items || !itemDiscount || !delivery || !deliveryDiscount || !tax || !total) return undefined;
  const currency = total.currency;
  // One order, one currency: a summary in two is not one this page can show.
  if ([items, itemDiscount, delivery, deliveryDiscount, tax].some((m) => m.currency !== currency))
    return undefined;
  const freeDelivery = freeDeliveryOf(json.freeDelivery);
  const whole =
    freeDelivery !== null && freeDelivery.threshold.currency === currency ? freeDelivery : null;
  const discount: Money = { amount: itemDiscount.amount + deliveryDiscount.amount, currency };
  return {
    freeDelivery: whole,
    // One mode at a time: an answer with both shows the whole-cart card only.
    sellerFreeDelivery:
      whole === null ? sellerFreeDeliveryOf(json.sellerFreeDelivery, currency) : null,
    items,
    discount,
    discountLines: discountLinesOf(json.discounts, discount),
    gifts: giftsOf(json.gifts, currency),
    packDates: linePackDatesOf(json.lines),
    code: codeAnswerOf(json.code),
    codesOn: json.discountCodes === true,
    coupons: couponsOf(json.coupons),
    delivery,
    tax,
    total,
    credit: checkoutCreditOf(json.credit, total),
  };
}

/** `POST orders/summary`: the order fields of Pay (no notes); nothing is reserved or charged. */
export function readCheckoutSummary(order: OrderRequestBody): Promise<ApiResult<CheckoutSummary>> {
  return call(
    'POST',
    'orders/summary',
    {
      addressId: order.addressId,
      deliveryMethods: order.deliveryMethods,
      ...(order.code === undefined ? {} : { code: order.code }),
    },
    checkoutSummaryOf,
  );
}

/**
 * `POST orders/summary` with no address: the server prices the goods of the cart only (BUG-054
 * part 2), with the discounts it gives now (the typed `code`'s too) and no delivery. Nothing is
 * reserved or charged.
 */
export function readCartSummary(
  postcode?: string,
  code?: string | null,
): Promise<ApiResult<CheckoutSummary>> {
  // The Deliver-to postcode only names the delivery zone of the free-delivery card; no price moves.
  return call(
    'POST',
    'orders/summary',
    {
      ...(postcode === undefined || postcode === '' ? {} : { postcode }),
      ...(code ? { code } : {}),
    },
    checkoutSummaryOf,
  );
}

/**
 * Where a placed order's payment stands (`GET orders/:id`): `confirmed` once Stripe's signed
 * event confirmed it (only then is it paid), `pending` while the order still waits for that event,
 * `not-paid` when the order was cancelled before it was paid (the hold was released). A paid order
 * an admin cancelled later is still `confirmed`: its status stays confirmed (admin-cancelled).
 */
export type OrderOutcome = 'confirmed' | 'pending' | 'not-paid';

function orderOutcomeOf(json: Record<string, unknown>): OrderOutcome | undefined {
  switch (json.status) {
    case 'confirmed':
      return 'confirmed';
    case 'pending-payment':
      return 'pending';
    case 'cancelled':
      return 'not-paid';
    default:
      return undefined;
  }
}

/** The references the API gave an order and its seller parts (`MP-7K3D-9QXA`, `MP-7K3D-9QXA-2`). */
export interface OrderReferences {
  readonly reference: string;
  /** By seller id. */
  readonly parts: Readonly<Record<string, string>>;
}

export function orderReferencesOf(json: Record<string, unknown>): OrderReferences | undefined {
  if (!isOrderReference(json.reference)) return undefined;
  const parts: Record<string, string> = {};
  for (const part of Array.isArray(json.sellerOrders) ? json.sellerOrders : []) {
    if (typeof part !== 'object' || part === null) continue;
    const { sellerId, reference } = part as { sellerId?: unknown; reference?: unknown };
    if (typeof sellerId === 'string' && isPartReference(reference)) parts[sellerId] = reference;
  }
  return { reference: json.reference, parts };
}

/** `GET orders/:id`: the references of one of the buyer's own orders, as the API wrote them. */
export function readOrderReferences(orderId: string): Promise<ApiResult<OrderReferences>> {
  if (!ORDER_ID.test(orderId)) return Promise.resolve({ kind: 'failed' });
  return call('GET', `orders/${orderId.toLowerCase()}`, undefined, orderReferencesOf);
}

/** `GET orders/:id`: only the payment outcome of one of the buyer's own orders is kept. */
export function readOrderOutcome(orderId: string): Promise<ApiResult<OrderOutcome>> {
  if (!ORDER_ID.test(orderId)) return Promise.resolve({ kind: 'failed' });
  return call('GET', `orders/${orderId.toLowerCase()}`, undefined, orderOutcomeOf);
}
