// The agent portal's relay to the API (ADR-0045 decision 7, on the ADR-0034 decision 3 pattern).
// Pure functions over `Request` and `Response`, so they are tested without a server. The relay
// forwards a closed allowlist of the agent's own identity routes and nothing else, sets
// `x-market-id` from the request host, and refuses an unsafe request that is not same-origin.
//
// Narrower than the admin and seller relays on purpose, because the portal is new and small:
//   - four routes, matched as exact strings (no ids, no templates);
//   - no query string ever crosses to the API;
//   - only the portal's own session cookie crosses, both ways.

import 'server-only';
import {
  CLIENT_ADDRESS_HEADER,
  MissingClientAddressError,
  signForRequest,
} from '@mondapac/panel-server/signer';
import type { PanelConfig, PanelHost } from './config.ts';

/**
 * The only API routes this portal may reach, by method: the agent's sign-in, its code step,
 * sign-out and the session summary (`identity/agent/*`, `@RoutePopulation('agent')`). Anything
 * else, including another population's routes, answers 404 without reaching the API.
 */
export const ALLOWED: Readonly<Record<string, ReadonlySet<string>>> = {
  GET: new Set(['identity/agent/session']),
  POST: new Set([
    'identity/agent/sign-in',
    'identity/agent/second-factor',
    'identity/agent/sign-out',
  ]),
};

/** The portal's session cookie (ADR-0045 decision 5): `__Host-session-agent-<MARKET>`. */
export const SESSION_COOKIE_PREFIX = '__Host-session-agent-';

/** The session cookie name of one Market: the only cookie that crosses the relay for a host. */
export const sessionCookieName = (marketId: string): string =>
  `${SESSION_COOKIE_PREFIX}${marketId}`;

/** Request headers that cross to the API. Everything else is dropped (the cookie is filtered). */
const FORWARDED_REQUEST_HEADERS = [
  'content-type',
  'accept',
  'origin',
  'sec-fetch-site',
  'x-csrf-token',
  // The API keeps only a coarse browser and system code of it on a new session (profile).
  'user-agent',
] as const;

/** Response headers that cross back to the browser (Set-Cookie is handled on its own). */
const FORWARDED_RESPONSE_HEADERS = ['content-type', 'retry-after'] as const;

/** The API issues the correlation id and returns it in this header (ADR-0034 decision 3). */
const CORRELATION_HEADER = 'x-correlation-id';

/** One structured line per failed relay: ids and codes only, never a body, cookie or token. */
export type RelayLog = (line: Record<string, string | number>) => void;
const stdoutLog: RelayLog = (line) => console.log(JSON.stringify(line));

/**
 * The largest body: an email (254) and a password (1024 bytes, which JSON may escape up to six
 * times), or a challenge token and a code. 8 KB is far above both.
 */
export const MAX_BODY_BYTES = 8 * 1024;

export function isAllowed(method: string, path: readonly string[]): boolean {
  return ALLOWED[method]?.has(path.join('/')) === true;
}

/** Lower case, no trailing dot on the host name; the port stays. */
export function normaliseHost(raw: string | null): string | null {
  if (raw === null) return null;
  const host = raw.trim().toLowerCase();
  if (host === '') return null;
  return host.replace(/\.(?=$|:)/, '');
}

export function panelHostFor(config: PanelConfig, rawHost: string | null): PanelHost | undefined {
  const host = normaliseHost(rawHost);
  return host === null ? undefined : config.hosts.find((entry) => entry.host === host);
}

/**
 * The `Cookie` header with the session cookie of the host's Market only (not another Market's,
 * not another panel's); null when there is none.
 */
export function sessionCookieOnly(raw: string | null, marketId: string): string | null {
  if (raw === null) return null;
  const name = `${sessionCookieName(marketId)}=`;
  const kept = raw
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(name));
  return kept.length === 0 ? null : kept.join('; ');
}

/** True for a `Set-Cookie` line that sets the session cookie of the host's Market. */
export function isSessionSetCookie(line: string, marketId: string): boolean {
  return line.trimStart().startsWith(`${sessionCookieName(marketId)}=`);
}

const jsonError = (status: number, code: string): Response =>
  new Response(JSON.stringify({ statusCode: status, code }), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });

const notFound = (): Response =>
  new Response(null, {
    status: 404,
    headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });

/**
 * Headers for a request to the API: the allowlist, the portal's session cookie only, the Market
 * of the host, and, when the portal has a signing key, the signed client address (ADR-0037). The
 * browser's own `x-client-address` is never forwarded; the signer reads only
 * `x-mp-client-address`, which `server.mjs` sets, and throws `MissingClientAddressError` when it
 * is absent.
 */
export function upstreamHeaders(
  request: Request,
  host: PanelHost,
  config: PanelConfig,
  nowMilliseconds: () => number = Date.now,
): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const cookie = sessionCookieOnly(request.headers.get('cookie'), host.marketId);
  if (cookie !== null) headers.set('cookie', cookie);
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

/**
 * Relays one browser request to the API. `fetchImpl` is injected for tests; the route handler
 * passes the global `fetch`.
 */
export async function relay(
  config: PanelConfig,
  request: Request,
  path: readonly string[],
  fetchImpl: typeof fetch = fetch,
  log: RelayLog = stdoutLog,
): Promise<Response> {
  const host = panelHostFor(config, request.headers.get('host'));
  if (host === undefined) return notFound();
  if (!isAllowed(request.method, path)) return notFound();
  const target = path.join('/');
  if (request.headers.has('authorization')) return jsonError(401, 'session.invalid');
  if (request.method !== 'GET') {
    // Unsafe method: same-origin only, whatever the API would do with a missing header.
    if (request.headers.get('sec-fetch-site') !== 'same-origin') {
      return jsonError(403, 'request.csrf');
    }
    if (request.headers.get('origin') !== host.origin) return jsonError(403, 'request.csrf');
  }
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY_BYTES) return jsonError(413, 'request.too-large');
  let body: string | undefined;
  if (request.method !== 'GET') {
    // Read the stream with a hard cap, so a chunked body without Content-Length is refused too.
    const read = await readCapped(request, MAX_BODY_BYTES);
    if (read === null) return jsonError(413, 'request.too-large');
    body = read;
  }
  let outgoing: Headers;
  try {
    outgoing = upstreamHeaders(request, host, config);
  } catch (error) {
    if (!(error instanceof MissingClientAddressError)) throw error;
    log({ msg: 'panel.relay.client-address-missing', method: request.method, path: target });
    return jsonError(503, 'access.unavailable');
  }
  let upstream: Response;
  try {
    // The path only: a query string of the browser never reaches the API.
    upstream = await fetchImpl(`${config.apiBaseUrl}/${target}`, {
      method: request.method,
      headers: outgoing,
      ...(body === undefined ? {} : { body }),
      redirect: 'manual',
      cache: 'no-store',
    });
  } catch {
    log({
      msg: 'panel.relay.upstream-unreachable',
      method: request.method,
      path: target,
      marketId: host.marketId,
    });
    return jsonError(503, 'access.unavailable');
  }
  if (upstream.status >= 400) {
    log({
      msg: 'panel.relay.error-answer',
      method: request.method,
      path: target,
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
  // Session answers must never be cached; the API sets no-store itself, this is the default.
  headers.set('cache-control', upstream.headers.get('cache-control') ?? 'private, no-store');
  headers.set('x-content-type-options', 'nosniff');
  for (const cookie of upstream.headers.getSetCookie()) {
    if (isSessionSetCookie(cookie, host.marketId)) headers.append('set-cookie', cookie);
  }
  return new Response(upstream.status === 204 ? null : await upstream.arrayBuffer(), {
    status: upstream.status,
    headers,
  });
}
