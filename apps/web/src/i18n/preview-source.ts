// The staff preview of a Draft language on the buyer site (ADR-0057 decision 10; language module
// build phase 8). An admin opens `/language-preview?token=…` from Settings › Languages; the route
// swaps the one-time token for a preview cookie (HttpOnly, Secure, SameSite=Lax) and sends the
// browser on to `/` without it. Every later request with the cookie asks the API for the preview's
// language and saved texts, reused at most TTL_MS per cookie, so ending the admin's session, removing
// the permission or Exit takes effect within seconds. Without the cookie nothing here runs: guests
// and buyers never see a preview. The preview changes the language only; it grants nothing else.
// No server-only marker: the proxy imports it too. The cookie value is never logged.
import { cookies, headers } from 'next/headers';
import { apiSendWith } from '../storefront/api.ts';
import { storefrontApiConfig, storefrontHostFor } from '../storefront/config.ts';
import type { StorefrontApiConfig } from '../storefront/config.ts';
import { DEFAULT_LOCALE } from './locale.ts';

/** How long a preview answer is reused per cookie: at most 5 seconds (ADR-0057 decision 10). */
export const PREVIEW_TTL_MS = 5_000;
/** How long a failed read is remembered. */
const FAILURE_TTL_MS = 2_000;
/** The preview answers kept per process; the oldest go first. */
const MAX_KEPT = 32;
const MAX_MESSAGES = 20_000;
const MAX_TEXT = 8_000;

/** The header the API reads the cookie value from (never a query: a query reaches logs). */
export const PREVIEW_HEADER = 'x-language-preview';
/** Where a preview link lands, and where Exit posts. */
export const PREVIEW_PATH = '/language-preview';
export const PREVIEW_EXIT_PATH = '/language-preview/exit';

const LANGUAGE = /^[a-z]{2,3}$/u;
const COOKIE_VALUE = /^mlc1_[A-Za-z0-9_-]{43}$/u;
const LINK_TOKEN = /^mlp1_[A-Za-z0-9_-]{43}$/u;

interface Incoming {
  get(name: string): string | null;
}

/** The preview cookie of a Market (host-only, path `/`, Secure: the `__Host-` prefix). */
export const previewCookieName = (marketId: string): string =>
  `__Host-language-preview-${marketId}`;

/** A preview the API confirmed: the language and its saved texts by key. */
export interface ActivePreview {
  readonly language: string;
  readonly messages: Readonly<Record<string, string>>;
}

interface Timed {
  readonly value: ActivePreview | null;
  readonly expires: number;
}

interface Store {
  readonly answers: Map<string, Timed>;
  readonly flights: Map<string, Promise<ActivePreview | null>>;
}

const STORE = Symbol.for('mondapac.storefront.preview-source');
type Holder = { [STORE]?: Store };

function store(): Store {
  const holder = globalThis as Holder;
  holder[STORE] ??= { answers: new Map(), flights: new Map() };
  return holder[STORE];
}

/** Forgets everything kept; for tests. */
export function resetPreviewSource(): void {
  store().answers.clear();
  store().flights.clear();
}

/** The Market of the host the request came to, or undefined for an unlisted host. */
export function previewMarketOf(
  config: StorefrontApiConfig | null,
  incoming: Incoming,
): string | undefined {
  return config === null ? undefined : storefrontHostFor(config, incoming.get('host'))?.marketId;
}

/** A well-formed preview cookie value, or null. */
export const previewCookieValue = (value: string | undefined | null): string | null =>
  typeof value === 'string' && COOKIE_VALUE.test(value) ? value : null;

/** A well-formed link token, or null. */
export const previewLinkToken = (value: string | undefined | null): string | null =>
  typeof value === 'string' && LINK_TOKEN.test(value) ? value : null;

/** Only a language code and text values, bounded; null when the shape is not a preview. */
export function previewOf(body: unknown): ActivePreview | null {
  if (typeof body !== 'object' || body === null) return null;
  const { language, messages } = body as { language?: unknown; messages?: unknown };
  if (typeof language !== 'string' || !LANGUAGE.test(language) || language === DEFAULT_LOCALE) {
    return null;
  }
  if (typeof messages !== 'object' || messages === null) return null;
  const entries = Object.entries(messages);
  if (entries.length > MAX_MESSAGES) return null;
  const out: Record<string, string> = {};
  for (const [key, text] of entries) {
    if (typeof text === 'string' && text.length <= MAX_TEXT) out[key] = text;
  }
  return { language, messages: out };
}

/** {@link readPreview} with its inputs given (the proxy, and tests). */
export async function readPreviewWith(
  config: StorefrontApiConfig | null,
  incoming: Incoming,
  cookie: string | null,
  now: () => number = Date.now,
): Promise<ActivePreview | null> {
  if (cookie === null || config === null) return null;
  const market = previewMarketOf(config, incoming);
  if (market === undefined) return null;
  const key = `${market}\u0000${cookie}`;
  const state = store();
  const kept = state.answers.get(key);
  if (kept !== undefined && kept.expires > now()) return kept.value;
  const running = state.flights.get(key);
  if (running !== undefined) return running;
  const started = (async () => {
    const answer = await apiSendWith<unknown>(
      config,
      incoming,
      'languages/preview',
      { method: 'GET', headers: { [PREVIEW_HEADER]: cookie } },
      now,
    );
    const value = answer.kind === 'ok' ? previewOf(answer.body) : null;
    state.answers.delete(key);
    state.answers.set(key, {
      value,
      expires: now() + (value === null ? FAILURE_TTL_MS : PREVIEW_TTL_MS),
    });
    while (state.answers.size > MAX_KEPT) {
      const oldest = state.answers.keys().next().value;
      if (oldest === undefined) break;
      state.answers.delete(oldest);
    }
    return value;
  })().finally(() => state.flights.delete(key));
  state.flights.set(key, started);
  return started;
}

/** The request's staff preview, or null (no cookie, or the API no longer confirms it). */
export async function readPreview(): Promise<ActivePreview | null> {
  const config = storefrontApiConfig();
  const incoming = await headers();
  const market = previewMarketOf(config, incoming);
  if (market === undefined) return null;
  const cookie = previewCookieValue((await cookies()).get(previewCookieName(market))?.value);
  return readPreviewWith(config, incoming, cookie);
}

/** What the redeem gives the site: the cookie value and when the preview ends. */
export interface RedeemedPreview {
  readonly cookie: string;
  readonly expiresAt: number;
}

/** Spends a link token once; null when the API refused it or answered something else. */
export async function redeemPreviewWith(
  config: StorefrontApiConfig | null,
  incoming: Incoming,
  token: string,
  now: () => number = Date.now,
): Promise<RedeemedPreview | null> {
  const answer = await apiSendWith<unknown>(
    config,
    incoming,
    'languages/preview/redeem',
    { method: 'POST', body: { token } },
    now,
  );
  if (answer.kind !== 'ok' || typeof answer.body !== 'object' || answer.body === null) return null;
  const { cookie, expiresAt } = answer.body as { cookie?: unknown; expiresAt?: unknown };
  const value = previewCookieValue(typeof cookie === 'string' ? cookie : null);
  const ends = typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN;
  if (value === null || !Number.isFinite(ends) || ends <= now()) return null;
  return { cookie: value, expiresAt: ends };
}

/** Ends the preview of a cookie on the API (Exit) and forgets its kept answer. */
export async function endPreviewWith(
  config: StorefrontApiConfig | null,
  incoming: Incoming,
  cookie: string,
  now: () => number = Date.now,
): Promise<void> {
  const market = previewMarketOf(config, incoming);
  if (market !== undefined) store().answers.delete(`${market}\u0000${cookie}`);
  await apiSendWith<unknown>(
    config,
    incoming,
    'languages/preview/end',
    { method: 'POST', headers: { [PREVIEW_HEADER]: cookie } },
    now,
  );
}
