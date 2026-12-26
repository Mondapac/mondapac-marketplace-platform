// The address search of the seller setup (seller sign-up PR 1.6): the buyer site's search (Mapbox,
// packages/panel-server/src/mapbox.ts) behind the panel's own routes under /api/address-search/.
// Mapbox is called from here, so the token never reaches the browser and Mapbox never learns the
// seller's network address, name or account. Only a signed-in seller may ask, and the limits
// are counted per account. What is typed travels in the body: an address never lands in an access log.
import 'server-only';
import {
  MAX_QUERY,
  MIN_QUERY,
  keepUrl,
  parseMapboxConfig,
  placesOf,
  streetUrl,
  type MapboxConfig,
  type Place,
} from '@mondapac/panel-server/mapbox';
import { fixedWindowLimiter, type RateLimiter } from '@mondapac/panel-server/rate-limit';
import { headers } from 'next/headers';
import type { FoundAddress } from '../setup/address-lookup.ts';
import { jsonError, panelHostFor, readCapped } from './bff.ts';
import { panelConfig, type PanelHost } from './config.ts';
import { serverGet, type ServerGet } from './server-fetch.ts';
import { SESSION_READ_TIMEOUT_MS } from './session.ts';

export type AddressAsk = 'search' | 'keep';

/** What one account may ask, and what this process asks Mapbox for all accounts together. */
export const SEARCHES_PER_MINUTE = 60;
export const SEARCHES_PER_DAY = 500;
export const PROCESS_SEARCHES_PER_MINUTE = 600;
export const PROCESS_SEARCHES_PER_DAY = 20_000;
/** The permanent answer of a picked address is the dearer one: a seller picks a few. */
export const KEEPS_PER_MINUTE = 5;
export const KEEPS_PER_DAY = 40;
export const PROCESS_KEEPS_PER_MINUTE = 60;
export const PROCESS_KEEPS_PER_DAY = 2000;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const TIMEOUT_MS = 4000;
const MAX_BODY_BYTES = 2048;

/**
 * The limits of one ask; a request must pass them all, in this order. Those of the account come
 * first: what they refuse does not use up what everybody shares.
 */
type Limits = readonly { readonly limiter: RateLimiter; readonly retryAfterSeconds: number }[];

export interface AddressSearchDeps {
  readonly config: MapboxConfig | null;
  readonly hostOf: (rawHost: string | null) => PanelHost | undefined;
  readonly session: () => Promise<ServerGet<{ readonly accountId: string }>>;
  readonly limits: Readonly<Record<AddressAsk, Limits>>;
  readonly fetch: typeof fetch;
}

const log = (fields: Record<string, unknown>) => console.warn(JSON.stringify(fields));

const json = (body: unknown): Response =>
  Response.json(body, {
    headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });

function throttled(retryAfterSeconds: number): Response {
  const answer = jsonError(429, 'request.throttled');
  answer.headers.set('retry-after', String(retryAfterSeconds));
  return answer;
}

/** Whether the setup page shows the search: a token is set and the Market has a country. */
export const searchIsOn = (deps: AddressSearchDeps, rawHost: string | null): boolean =>
  countryOf(deps, deps.hostOf(rawHost)) !== undefined;

const countryOf = (deps: AddressSearchDeps, host: PanelHost | undefined): string | undefined =>
  host === undefined ? undefined : deps.config?.countries.get(host.marketId);

async function askMapbox(
  deps: AddressSearchDeps,
  url: string,
  ask: AddressAsk,
): Promise<readonly Place[] | null> {
  // The URL carries the token and the address: only the ask and the outcome are logged.
  try {
    const response = await deps.fetch(url, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      log({ msg: 'panel.address-search.refused', ask, status: response.status });
      return null;
    }
    return placesOf(await response.json()).filter((place) => place.street !== '');
  } catch (error) {
    const name = error instanceof Error ? error.name : 'unknown';
    log({ msg: 'panel.address-search.failed', ask, error: name });
    return null;
  }
}

/** What the page needs of a place: no position and no id of Mapbox. */
const foundOf = ({ street, suburb, region, postcode }: Place): FoundAddress => ({
  street,
  suburb,
  region,
  postcode,
});

/** The typed text of the body `{ q }`, or null when it is anything else. */
function queryOf(body: string | null): string | null {
  if (body === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  const q = (parsed as { q?: unknown } | null)?.q;
  if (typeof q !== 'string') return null;
  const query = q.replace(/\s+/gu, ' ').trim();
  return query.length < MIN_QUERY || query.length > MAX_QUERY ? null : query;
}

/**
 * POST /api/address-search/search `{ q }`: `{ places }`, street addresses that match the typed text.
 * POST /api/address-search/keep `{ q }`: `{ place }`, the picked address asked once more as Mapbox's
 * permanent answer, the only one its terms let us store; null when it finds none.
 */
export async function answerAddress(
  deps: AddressSearchDeps,
  request: Request,
  ask: AddressAsk,
): Promise<Response> {
  const host = deps.hostOf(request.headers.get('host'));
  const country = countryOf(deps, host);
  if (host === undefined || country === undefined) return jsonError(404, 'address-search.off');
  // The panel's own page only, like every unsafe method of the relay.
  if (
    request.headers.get('sec-fetch-site') !== 'same-origin' ||
    request.headers.get('origin') !== host.origin
  ) {
    return jsonError(403, 'request.csrf');
  }
  const query = queryOf(await readCapped(request, MAX_BODY_BYTES));
  if (query === null) return jsonError(400, 'validation.failed');
  const session = await deps.session();
  if (session.kind === 'signed-out') return jsonError(401, 'session.invalid');
  if (session.kind !== 'ok') return jsonError(503, 'access.unavailable');
  for (const { limiter, retryAfterSeconds } of deps.limits[ask]) {
    if (!limiter.take(session.body.accountId)) return throttled(retryAfterSeconds);
  }
  const { token } = deps.config!;
  const url = ask === 'search' ? streetUrl(token, country, query) : keepUrl(token, country, query);
  const places = await askMapbox(deps, url, ask);
  if (places === null) return jsonError(503, 'address-search.unavailable');
  if (ask === 'search') return json({ places: places.map(foundOf) });
  return json({ place: places[0] === undefined ? null : foundOf(places[0]) });
}

type Caps = Readonly<Record<'minute' | 'day', number>>;

const WINDOWS = [
  { window: 'minute', ms: MINUTE_MS, retryAfterSeconds: 60 },
  { window: 'day', ms: DAY_MS, retryAfterSeconds: 3600 },
] as const;

const limitsOf = (ask: AddressAsk, account: Caps, all: Caps): Limits => [
  ...WINDOWS.map(({ window, ms, retryAfterSeconds }) => ({
    limiter: fixedWindowLimiter(account[window], ms),
    retryAfterSeconds,
  })),
  ...WINDOWS.map(({ window, ms, retryAfterSeconds }) => ({
    limiter: fixedWindowLimiter(Infinity, ms, {
      total: all[window],
      // Once per window at most: an alert rule can watch this message.
      onTotalSpent: () => log({ msg: 'panel.address-search.process-limit', ask, window }),
    }),
    retryAfterSeconds,
  })),
];

/** Fresh limits: one set per process, or per test. */
export const addressSearchLimits = (): AddressSearchDeps['limits'] => ({
  search: limitsOf(
    'search',
    { minute: SEARCHES_PER_MINUTE, day: SEARCHES_PER_DAY },
    { minute: PROCESS_SEARCHES_PER_MINUTE, day: PROCESS_SEARCHES_PER_DAY },
  ),
  keep: limitsOf(
    'keep',
    { minute: KEEPS_PER_MINUTE, day: KEEPS_PER_DAY },
    { minute: PROCESS_KEEPS_PER_MINUTE, day: PROCESS_KEEPS_PER_DAY },
  ),
});

let cached: AddressSearchDeps | undefined;

/**
 * This process's dependencies, read once. instrumentation.ts calls it at start-up, so a malformed
 * MAPBOX_* value stops the panel before any page is served.
 */
export function addressSearchDeps(): AddressSearchDeps {
  cached ??= {
    config: parseMapboxConfig(process.env),
    hostOf: (rawHost) => panelHostFor(panelConfig(), rawHost),
    session: () =>
      serverGet<{ readonly accountId: string }>('identity/seller/session', {
        timeoutMs: SESSION_READ_TIMEOUT_MS,
      }),
    limits: addressSearchLimits(),
    fetch: (input, init) => fetch(input, init),
  };
  return cached;
}

/** For the address page: whether to show the search on this request's host. */
export async function addressSearchOn(): Promise<boolean> {
  return searchIsOn(addressSearchDeps(), (await headers()).get('host'));
}
