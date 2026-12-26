// Continue with Google or Facebook through the buyer site's relay (buyer sign-in phase 1, PR 3). The start
// and the callback are top-level browser navigations that answer with redirects, so they follow
// rules of their own beside the JSON relay (session-relay.ts):
//
// - Only GET, only the configured providers' two paths, and only the query parameters each needs,
//   each when well shaped (`intent`, `source` and `arm` on the start; `code`, `state` and `error` on the callback).
// - The start must come from the site itself (or a typed address); the callback comes from the
//   provider's page, a cross-site navigation, and is protected by the API's checks instead: the
//   state bound to the flow cookie, PKCE and the ID token's nonce.
// - Only the session cookie and the flow cookie cross, both ways.
// - The start's redirect must go to the provider's own sign-in page. The callback's redirect is
//   rebuilt on this host as /account?social=<outcome>&via=<provider>: nothing else of the API's target crosses.
// - Anything else (an error answer, a lost connection, a redirect elsewhere) ends on
//   /account?social=<failure>, never on a JSON page.
// - Right after a sign-in, the browser's guest cart is merged into the account, as for the other
//   sign-ins.
// The query is never logged: it carries the provider's one-time code.

import 'server-only';
import { MissingClientAddressError } from '@mondapac/panel-server/signer';
import type { StorefrontApiConfig, StorefrontHost } from './config.ts';
import { isSocialOutcome, type SocialOutcome } from './social-outcomes.ts';
import {
  MERGE_TIMEOUT_MS,
  mergeGuestCart,
  passedSetCookies,
  readAnswerCapped,
  sessionCookieNames,
  sessionUpstreamHeaders,
  setCookieValue,
  type RelayLog,
} from './session-relay.ts';

/** The providers the buyer site can start, with the only origin each start may redirect to. */
const PROVIDER_ORIGINS: Readonly<Record<string, string>> = Object.freeze({
  google: 'https://accounts.google.com',
  facebook: 'https://www.facebook.com',
});

/** The callback trades a code with the provider and checks its keys: it may take a while. */
export const SOCIAL_TIMEOUT_MS = 15_000;

/** A read may come from the site itself, a typed address or bookmark, or an old browser. */
const START_FETCH_SITES: ReadonlySet<string | null> = new Set(['same-origin', 'none', null]);

const INTENTS: ReadonlySet<string> = new Set(['sign-in', 'link']);
/** Where an account made by this start came from, and its comparison group (closed lists, as the API's). */
const SOURCES: ReadonlySet<string> = new Set(['popup', 'cart', 'checkout', 'follow', 'other']);
const ARMS: ReadonlySet<string> = new Set(['A', 'B']);
/** The provider's one-time code (printable ASCII, no spaces), the API's state and an error code. */
const CODE_SHAPE = /^[\x21-\x7e]{1,2048}$/;
const STATE_SHAPE = /^[A-Za-z0-9_-]{1,128}$/;
const ERROR_SHAPE = /^[a-z_]{1,64}$/;

/** Whether a request is a provider start or callback the buyer site relays. */
export function isSocialTarget(method: string, path: readonly string[]): boolean {
  return (
    method === 'GET' &&
    path.length === 5 &&
    path[0] === 'identity' &&
    path[1] === 'customer' &&
    path[2] === 'social' &&
    Object.hasOwn(PROVIDER_ORIGINS, path[3] ?? '') &&
    (path[4] === 'start' || path[4] === 'callback')
  );
}

/**
 * The query that crosses: each kept parameter only when well shaped, nothing else. `counted` false
 * (Global Privacy Control): neither the source nor the group.
 */
export function socialQuery(url: string, step: 'start' | 'callback', counted: boolean): string {
  let params: URLSearchParams;
  try {
    params = new URL(url).searchParams;
  } catch {
    return '';
  }
  const kept = new URLSearchParams();
  const keep = (name: string, shape: (value: string) => boolean) => {
    const value = params.get(name);
    if (value !== null && shape(value)) kept.set(name, value);
  };
  if (step === 'start') {
    keep('intent', (value) => INTENTS.has(value));
    if (counted) {
      keep('source', (value) => SOURCES.has(value));
      if (kept.has('source')) keep('arm', (value) => ARMS.has(value));
    }
  } else {
    keep('code', (value) => CODE_SHAPE.test(value));
    keep('state', (value) => STATE_SHAPE.test(value));
    keep('error', (value) => ERROR_SHAPE.test(value));
  }
  const text = kept.toString();
  return text === '' ? '' : `?${text}`;
}

/** The page the buyer lands on: the account page with the outcome, on this host only. */
const landing = (host: StorefrontHost, provider: string, outcome: SocialOutcome): string =>
  `${host.origin}/account?social=${outcome}&via=${encodeURIComponent(provider)}`;

function redirect(location: string, setCookies: readonly string[] = []): Response {
  const headers = new Headers({
    location,
    'cache-control': 'private, no-store',
    // The callback's address holds the provider's code: never sent on as a Referer.
    'referrer-policy': 'no-referrer',
  });
  for (const cookie of setCookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 302, headers });
}

/** The outcome an API redirect names, read from its target; null when it names none we know. */
function outcomeOf(location: string | null): SocialOutcome | null {
  if (location === null) return null;
  try {
    const value = new URL(location).searchParams.get('social');
    return isSocialOutcome(value) ? value : null;
  } catch {
    return null;
  }
}

/** Whether a start's redirect goes to the provider's own sign-in page over https. */
function isProviderPage(location: string | null, provider: string): boolean {
  if (location === null) return false;
  try {
    const url = new URL(location);
    return url.protocol === 'https:' && url.origin === PROVIDER_ORIGINS[provider];
  } catch {
    return false;
  }
}

/** The outcome shown when the API answered with an error instead of a redirect. */
function failureOf(status: number, step: 'start' | 'callback'): SocialOutcome {
  if (step === 'start' && status === 404) return 'not-configured';
  // A link callback whose session ended answers 401 (identity's edge case 6).
  if (status === 401) return 'sign-in-required';
  return 'failed';
}

/**
 * Relays a provider start or callback (see the file comment). `path` is
 * `identity/customer/social/<provider>/<start|callback>`, already checked by `isSocialTarget`.
 */
export async function relaySocialSignIn(
  config: StorefrontApiConfig,
  request: Request,
  host: StorefrontHost,
  path: readonly string[],
  fetchImpl: typeof fetch,
  log: RelayLog,
): Promise<Response> {
  const provider = path[3] ?? '';
  const step = path[4] === 'start' ? 'start' : 'callback';
  const logged = `identity/customer/social/${provider}/${step}`;
  if (step === 'start' && !START_FETCH_SITES.has(request.headers.get('sec-fetch-site')))
    return redirect(landing(host, provider, 'failed'));
  if (request.headers.has('authorization')) return redirect(landing(host, provider, 'failed'));

  let outgoing: Headers;
  try {
    outgoing = sessionUpstreamHeaders(request, host, config, Date.now, 'social');
  } catch (error) {
    if (!(error instanceof MissingClientAddressError)) throw error;
    log({ msg: 'storefront.session.client-address-missing', method: 'GET', path: logged });
    return redirect(landing(host, provider, 'failed'));
  }
  // A navigation: the API answers with a redirect, never JSON the page reads.
  outgoing.delete('content-type');

  let upstream: Response;
  try {
    upstream = await fetchImpl(
      `${config.apiBaseUrl}/${path.join('/')}${socialQuery(request.url, step, request.headers.get('sec-gpc') !== '1')}`,
      {
        method: 'GET',
        headers: outgoing,
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(SOCIAL_TIMEOUT_MS),
      },
    );
  } catch {
    log({
      msg: 'storefront.session.upstream-unreachable',
      method: 'GET',
      path: logged,
      marketId: host.marketId,
    });
    return redirect(landing(host, provider, 'failed'));
  }
  // The flow cookie set (start) or cleared (callback), and the session a sign-in opened.
  const setCookies = passedSetCookies(upstream, host.marketId, 'social');
  // Nothing of the API's body crosses; read it only to free the connection.
  await upstream.body?.cancel().catch(() => undefined);
  const location = upstream.headers.get('location');

  if (upstream.status !== 302) {
    log({
      msg: 'storefront.session.error-answer',
      method: 'GET',
      path: logged,
      status: upstream.status,
      marketId: host.marketId,
      correlationId: upstream.headers.get('x-correlation-id') ?? '',
    });
    return redirect(landing(host, provider, failureOf(upstream.status, step)), setCookies);
  }

  if (step === 'start') {
    if (isProviderPage(location, provider) && location !== null)
      return redirect(location, setCookies);
    log({
      msg: 'storefront.session.social-redirect-refused',
      path: logged,
      marketId: host.marketId,
    });
    return redirect(landing(host, provider, 'failed'));
  }

  const outcome = outcomeOf(location);
  if (outcome === null) {
    log({
      msg: 'storefront.session.social-redirect-refused',
      path: logged,
      marketId: host.marketId,
    });
    return redirect(landing(host, provider, 'failed'), setCookies);
  }
  if (outcome === 'signed-in' || outcome === 'signed-up') {
    setCookies.push(
      ...(await mergeAfterSocialSignIn(config, request, host, setCookies, fetchImpl, log)),
    );
  }
  return redirect(landing(host, provider, outcome), setCookies);
}

/**
 * Moves this browser's guest cart into the account a provider sign-in just opened. The callback's
 * answer has no CSRF token, so the session is read first for it. A failure is logged and never
 * undoes the sign-in.
 */
async function mergeAfterSocialSignIn(
  config: StorefrontApiConfig,
  request: Request,
  host: StorefrontHost,
  setCookies: readonly string[],
  fetchImpl: typeof fetch,
  log: RelayLog,
): Promise<string[]> {
  const names = sessionCookieNames(host.marketId);
  const session = setCookieValue(setCookies, names.session);
  const guest = request.headers.get('cookie')?.includes(`${names.guestCart}=`) === true;
  if (session === null || !guest) return [];
  let body: ArrayBuffer | null;
  try {
    const headers = sessionUpstreamHeaders(request, host, config);
    headers.delete('content-type');
    headers.set('accept', 'application/json');
    headers.set('sec-fetch-site', 'same-origin');
    headers.set('cookie', `${names.session}=${session}`);
    const read = await fetchImpl(`${config.apiBaseUrl}/identity/customer/session`, {
      method: 'GET',
      headers,
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(MERGE_TIMEOUT_MS),
    });
    body = read.ok ? await readAnswerCapped(read, 64 * 1024) : null;
  } catch {
    body = null;
  }
  if (body === null) {
    log({ msg: 'storefront.session.merge-skipped', marketId: host.marketId });
    return [];
  }
  return mergeGuestCart(config, request, host, { setCookies, body }, fetchImpl, log);
}
