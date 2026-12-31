import 'server-only';
import { headers } from 'next/headers';
import {
  CLIENT_ADDRESS_HEADER,
  MissingClientAddressError,
  signForRequest,
} from '@mondapac/panel-server';
import { storefrontApiConfig, storefrontHostFor, type StorefrontApiConfig } from './config.ts';
import { carriesModulePictures, ownMarketPictures } from './picture-market.ts';
import { cachedPageRead, keepPageRead, type KeepRule } from './page-read-cache.ts';

// The buyer site's one way to read the API: a GET of a public route from a server component. It
// sends the Market of the host the buyer came to (`x-market-id`) and, with a signing key, the
// buyer's address as server.mjs saw it (`x-client-address`, ADR-0037), so the API rate-limits
// each buyer rather than the whole site. No cookie and no session go with it: these routes are
// anonymous. Reads that need the buyer's session come with their own package.

/** How long a read may take before the page renders without it. */
export const READ_TIMEOUT_MS = 3000;

/**
 * How long a page's main read may take ({@link MAIN_READS}). Without it the page can only show its
 * error, so it waits longer. Straight after the server starts, all reads of a page are slow
 * together (measured 31 Dec 2026: the tree took up to 5.6 s, the product list just over 3 s, and
 * the next visit was fine).
 */
export const MAIN_READ_TIMEOUT_MS = 10_000;

/**
 * The public GET routes a page cannot be drawn without. Everything else is left out when slow. A
 * caller for which one of them is only a part (a shelf, a popup) passes {@link READ_TIMEOUT_MS}.
 */
const MAIN_READS: readonly RegExp[] = [
  /^catalog\/categories$/u,
  /^search\/(?:products|offers|stores\/directory)$/u,
  /^search\/product-detail\/[^/]+$/u,
  /^sellers\/stores(?:\/[^/]+)?$/u,
  /^catalog\/brands(?:\/[^/]+)?$/u,
  /^storefront\/pages\/home$/u,
  /^storefront\/landing\/[^/]+$/u,
  /^blog\/posts(?:\/[^/]+)?$/u,
];

/**
 * How long the proxy waits for its "does this page exist" read. A time-out leaves the request to
 * the page, which reads again with its full limit ({@link readLimitOf}) and shows its own error state.
 */
export const PROXY_READ_TIMEOUT_MS = 1000;

/** How one read behaves beyond the defaults. */
export interface ReadOptions {
  /** Abort after this many milliseconds instead of the route's own limit ({@link readLimitOf}). */
  readonly timeoutMs?: number;
  /**
   * Share the answer through the short page-read cache (./page-read-cache.ts), keyed by the
   * request's Market and the path, keeping only the answers this rule allows.
   */
  readonly share?: KeepRule;
}

export type ApiRead<T> =
  /** API_BASE_URL is empty: the caller answers sample data. */
  | { readonly kind: 'off' }
  | { readonly kind: 'ok'; readonly body: T }
  /**
   * Refused, unreachable, too slow, not JSON, or the host is not listed. When the API refused,
   * `status` is its status and `code` its error code, if the body had one: a caller tells "no
   * such thing" from a fault by the module's own code, never by a bare 404 (a missing route).
   */
  | { readonly kind: 'failed'; readonly status?: number; readonly code?: string };

interface RequestHeaders {
  get(name: string): string | null;
}

const log = (line: Readonly<Record<string, unknown>>): void => {
  console.log(JSON.stringify(line));
};

/** The route without its query, for logs: a query can hold what a buyer typed. */
const routeOf = (path: string): string =>
  // An invite token is a credential: the log names the route, not the link.
  (path.split('?')[0] ?? '').replace(/^(customers\/store-invitations\/).+$/, '$1:token');

/** How long a GET of this path may take when the caller names no limit. */
export const readLimitOf = (path: string): number => {
  const route = path.split('?')[0] ?? '';
  return MAIN_READS.some((main) => main.test(route)) ? MAIN_READ_TIMEOUT_MS : READ_TIMEOUT_MS;
};

/**
 * The URL of a path relative to the API root, or null when the path could leave the route meant:
 * a leading slash, a backslash, a fragment, white space, or a dot segment (plain or encoded) that
 * the URL parser would fold away. Callers still encode every value they put in a path.
 */
function urlOf(origin: string, path: string): string | null {
  if (path.startsWith('/') || /[#\\\s]/u.test(path)) return null;
  const url = new URL(`${origin}/${path}`);
  if (url.origin !== origin || url.pathname !== `/${routeOf(path)}`) return null;
  return url.href;
}

/** The `code` of an API error body, when it is JSON with a short string code. */
async function errorCodeOf(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.json();
    const code =
      typeof body === 'object' && body !== null ? (body as { code?: unknown }).code : undefined;
    return typeof code === 'string' && /^[a-z0-9.-]{1,64}$/u.test(code) ? code : undefined;
  } catch {
    return undefined;
  }
}

/** A call other than a plain GET: its method, extra headers and JSON body. */
export interface ApiSend {
  readonly method: 'GET' | 'POST';
  /** Extra request headers (names in lower case); never `x-market-id` or the client address. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Sent as JSON. */
  readonly body?: unknown;
}

/** What a read does with an answer that is ok: parse it into the caller's type. */
type ReadBody<T> = (response: Response) => Promise<T>;

/** One GET of a public API route; {@link apiGetWith} and {@link apiGetBytesWith} differ in the body. */
async function readWith<T>(
  config: StorefrontApiConfig | null,
  incoming: RequestHeaders,
  path: string,
  nowMilliseconds: () => number,
  accept: string,
  readBody: ReadBody<T>,
  timeoutMs: number,
  send?: ApiSend,
): Promise<ApiRead<T>> {
  if (config === null) return { kind: 'off' };
  const url = urlOf(config.apiBaseUrl, path);
  if (url === null) {
    log({ msg: 'storefront.api-read-bad-path' });
    return { kind: 'failed' };
  }
  const host = storefrontHostFor(config, incoming.get('host'));
  if (host === undefined) {
    log({ msg: 'storefront.api-read-unknown-host', path: routeOf(path) });
    return { kind: 'failed' };
  }
  try {
    const upstream = new Headers(send?.headers ?? {});
    upstream.set('accept', accept);
    upstream.set('x-market-id', host.marketId);
    if (send?.body !== undefined) upstream.set('content-type', 'application/json');
    if (config.clientAddressKey !== null) {
      upstream.set(
        CLIENT_ADDRESS_HEADER,
        signForRequest({
          key: config.clientAddressKey,
          marketId: host.marketId,
          headers: incoming,
          nowSeconds: Math.floor(nowMilliseconds() / 1000),
        }),
      );
    }
    const response = await fetch(url, {
      method: send?.method ?? 'GET',
      ...(send?.body === undefined ? {} : { body: JSON.stringify(send.body) }),
      headers: upstream,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      log({ msg: 'storefront.api-read-refused', path: routeOf(path), status: response.status });
      const code = await errorCodeOf(response);
      return code === undefined
        ? { kind: 'failed', status: response.status }
        : { kind: 'failed', status: response.status, code };
    }
    const body = await readBody(response);
    return {
      kind: 'ok',
      body: carriesModulePictures(path) ? ownMarketPictures(body, host.marketId) : body,
    };
  } catch (error) {
    // A missing address means the request did not come through server.mjs; never sent unsigned.
    const reason =
      error instanceof MissingClientAddressError
        ? 'client-address-missing'
        : error instanceof Error
          ? error.name
          : 'unknown';
    log({ msg: 'storefront.api-read-failed', path: routeOf(path), error: reason });
    return { kind: 'failed' };
  }
}

/**
 * One call of a public API route with a method, extra headers and a JSON body (the staff preview's
 * redeem, read and end). Never shared through the page-read cache; otherwise as {@link apiGetWith}.
 */
export async function apiSendWith<T>(
  config: StorefrontApiConfig | null,
  incoming: RequestHeaders,
  path: string,
  send: ApiSend,
  nowMilliseconds: () => number = Date.now,
): Promise<ApiRead<T>> {
  return readWith(
    config,
    incoming,
    path,
    nowMilliseconds,
    'application/json',
    async (response) => (await response.json()) as T,
    READ_TIMEOUT_MS,
    send,
  );
}

/** {@link apiGet} with its inputs given (the proxy's read, and tests). */
export async function apiGetWith<T>(
  config: StorefrontApiConfig | null,
  incoming: RequestHeaders,
  path: string,
  nowMilliseconds: () => number = Date.now,
  options: ReadOptions = {},
): Promise<ApiRead<T>> {
  const read = () =>
    readWith(
      config,
      incoming,
      path,
      nowMilliseconds,
      'application/json',
      async (response) => (await response.json()) as T,
      options.timeoutMs ?? readLimitOf(path),
    );
  const keep = options.share;
  // The Market of the listed host the request came to; an unlisted host is never cached (its read
  // fails anyway) and the sample (no API) has nothing to cache.
  const marketId =
    config === null ? undefined : storefrontHostFor(config, incoming.get('host'))?.marketId;
  if (keep === undefined || marketId === undefined) return read();
  const hit = cachedPageRead<T>(marketId, path, nowMilliseconds());
  if (hit !== undefined) return hit;
  const answer = await read();
  keepPageRead(marketId, path, answer, keep, nowMilliseconds());
  return answer;
}

/** The most bytes of a picture read from the API: a store image is a rendition of a few hundred KB. */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/**
 * The body of a response, read in chunks and aborted as soon as it passes `limit` bytes, so a
 * body with no (or a false) Content-Length never fills memory first. The stream is cancelled
 * before the error is thrown.
 */
async function readCapped(response: Response, limit: number): Promise<Uint8Array> {
  const body = response.body;
  if (body === null) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new RangeError('the picture is too large');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/** A picture the API answered: its bytes and the type it declared. */
export interface ApiBytes {
  readonly bytes: Uint8Array;
  readonly contentType: string;
}

/** {@link apiGetBytes} with its inputs given, for tests. */
export async function apiGetBytesWith(
  config: StorefrontApiConfig | null,
  incoming: RequestHeaders,
  path: string,
  nowMilliseconds: () => number = Date.now,
): Promise<ApiRead<ApiBytes>> {
  return readWith(
    config,
    incoming,
    path,
    nowMilliseconds,
    'image/jpeg',
    async (response) => {
      const declared = Number(response.headers.get('content-length') ?? '0');
      if (declared > MAX_IMAGE_BYTES) throw new RangeError('the picture is too large');
      const bytes = await readCapped(response, MAX_IMAGE_BYTES);
      return { bytes, contentType: response.headers.get('content-type') ?? '' };
    },
    READ_TIMEOUT_MS,
  );
}

/**
 * A GET of a public API route (`path` without the leading slash, query included, every value
 * encoded with `encodeURIComponent` by the caller) for the
 * current request. Answers `off` while API_BASE_URL is empty, so the caller keeps its sample.
 */
export async function apiGet<T>(path: string, options: ReadOptions = {}): Promise<ApiRead<T>> {
  const config = storefrontApiConfig();
  if (config === null) return { kind: 'off' };
  const incoming = await headers();
  return apiGetWith<T>(config, incoming, path, Date.now, options);
}

/** A GET of a public API route that answers a picture, for the current request (see {@link apiGet}). */
export async function apiGetBytes(path: string): Promise<ApiRead<ApiBytes>> {
  const config = storefrontApiConfig();
  if (config === null) return { kind: 'off' };
  const incoming = await headers();
  return apiGetBytesWith(config, incoming, path);
}
