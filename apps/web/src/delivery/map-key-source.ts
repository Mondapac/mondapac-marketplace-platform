import 'server-only';
import { PROXY_READ_TIMEOUT_MS, apiGetWith } from '../storefront/api.ts';
import type { StorefrontApiConfig } from '../storefront/config.ts';
import type { KeepRule } from '../storefront/page-read-cache.ts';
import { mapConfig, parseMapConfig, type MapConfig } from './map-config.ts';

const MAP_KEY = 'shipping/map-key';
const COUNTRY = /^[a-z]{2}$/;
/**
 * A failure is kept too: it means "off", and a slow API then holds up a page only once in a while. Not
 * a 429: the API counts each visitor, and one who asked too often must not turn the map off for all.
 */
const keep: KeepRule = (answer) => !(answer.kind === 'failed' && answer.status === 429);
/** A refused token is logged once, not at every page. */
let refused: string | null = null;

/** The site's own configuration; a malformed one (start-up already refused it) reads as none. */
function ownMap(): MapConfig | null {
  try {
    return mapConfig();
  } catch {
    return null;
  }
}

/** The map an answer of the API gives, checked as the site's own configuration is. */
function savedMap(body: unknown): MapConfig | null {
  const { token, style } = (body ?? {}) as { readonly token?: unknown; readonly style?: unknown };
  if (typeof token !== 'string' || token === '' || typeof style !== 'string') return null;
  try {
    return parseMapConfig({
      MAPBOX_MAP_TOKEN: token,
      MAPBOX_MAP_STYLE: style,
      // A search token this server still holds never goes to a browser, also when an admin saved it here.
      MAPBOX_SEARCH_TOKEN: process.env['MAPBOX_SEARCH_TOKEN'],
    });
  } catch {
    if (refused !== token) console.log(JSON.stringify({ msg: 'storefront.map-key.refused' }));
    refused = token;
    return null;
  }
}

const read = (config: StorefrontApiConfig, incoming: Headers) =>
  apiGetWith<unknown>(config, incoming, MAP_KEY, Date.now, {
    share: keep,
    timeoutMs: PROXY_READ_TIMEOUT_MS,
  });

/**
 * The country (lower case) the API searches addresses in for this request's Market, or null: no search,
 * no API, or no answer. It comes with the map's token, so a page asks once for both.
 */
export async function readSearchCountryWith(
  config: StorefrontApiConfig | null,
  incoming: Headers,
): Promise<string | null> {
  if (config === null) return null;
  const answer = await read(config, incoming);
  const country =
    answer.kind === 'ok'
      ? (answer.body as { readonly searchCountry?: unknown } | null)?.searchCountry
      : null;
  return typeof country === 'string' && COUNTRY.test(country) ? country : null;
}

/**
 * The Deliver to map's token and style for this request, or null for no street map: the ones an admin
 * saved on Settings > Connections (ADR-0080). Only while nothing was ever saved there are they
 * the site's own (MAPBOX_MAP_*). After a token was taken away, and when the API does not
 * answer, there is none. The proxy (the page's policy) and the page share one read.
 */
export async function readMapConfigWith(
  config: StorefrontApiConfig | null,
  incoming: Headers,
): Promise<MapConfig | null> {
  // Without an API there is no address search, so no map either.
  if (config === null) return null;
  const answer = await read(config, incoming);
  if (answer.kind !== 'ok') return null;
  const state = (answer.body as { readonly state?: unknown } | null)?.state;
  if (state === 'server') return ownMap();
  return state === 'panel' ? savedMap(answer.body) : null;
}
