// Mapbox Geocoding (v6) for the address search of the buyer site (Deliver to, the address book) and
// of the seller panel (the setup's address step): configuration, the request URLs and the mapping
// of an answer to `Place`. Pure functions, no `server-only` import, so tests run them directly; the
// token is only ever used on the server (places-server.ts, the panel's address-search.ts). john
// chose Mapbox on 20 Oct 2026 (design/storefront-prototypes/map-address-options-fa.md).

/** A point on the map (WGS 84 degrees). */
export interface GeoPoint {
  readonly lat: number;
  readonly lng: number;
}

/** An address or a suburb the address lookup knows. */
export interface Place {
  readonly id: string;
  /** The street part ("12 Example Street"); empty for a suburb. */
  readonly street: string;
  readonly suburb: string;
  /** The state or region as written in an address ("QLD"). */
  readonly region: string;
  readonly postcode: string;
  readonly point: GeoPoint;
}

type Env = Readonly<Record<string, string | undefined>>;

export interface MapboxConfig {
  /** The search token; server-side only, never sent to the browser. */
  readonly token: string;
  /** Market code -> ISO 3166-1 alpha-2 country code (lower case) searched for that Market. */
  readonly countries: ReadonlyMap<string, string>;
}

const MARKET_ID = /^[A-Z]{2}$/u;
const COUNTRY = /^[a-z]{2}$/u;
const TOKEN = /^[A-Za-z0-9._-]{20,400}$/u;

/**
 * MAPBOX_SEARCH_TOKEN and MAPBOX_COUNTRIES (`MARKET=country` pairs, for example `AU=au`). Both
 * empty: null, and the modal keeps its sample lookup. One without the other, or anything
 * malformed, throws, so start-up fails rather than searching the wrong country.
 */
export function parseMapboxConfig(env: Env): MapboxConfig | null {
  const token = env['MAPBOX_SEARCH_TOKEN']?.trim() ?? '';
  const raw = env['MAPBOX_COUNTRIES']?.trim() ?? '';
  if (token === '' && raw === '') return null;
  if (token === '' || raw === '') {
    throw new Error('MAPBOX_SEARCH_TOKEN and MAPBOX_COUNTRIES must be set together');
  }
  if (!TOKEN.test(token)) throw new Error('MAPBOX_SEARCH_TOKEN is not a Mapbox token');
  const countries = new Map<string, string>();
  for (const entry of raw.split(',')) {
    const [market, country, ...rest] = entry.split('=').map((part) => part.trim());
    if (rest.length > 0 || !market || !country) {
      throw new Error(`MAPBOX_COUNTRIES: '${entry.trim()}' is not MARKET=country`);
    }
    if (!MARKET_ID.test(market))
      throw new Error(`MAPBOX_COUNTRIES: '${market}' is not a Market code`);
    const lower = country.toLowerCase();
    if (!COUNTRY.test(lower))
      throw new Error(`MAPBOX_COUNTRIES: '${country}' is not a country code`);
    if (countries.has(market)) throw new Error(`MAPBOX_COUNTRIES: '${market}' is listed twice`);
    countries.set(market, lower);
  }
  return { token, countries };
}

const BASE = 'https://api.mapbox.com/search/geocode/v6';

/** Most suggestions asked for (the modal lists up to six). */
export const MAX_SUGGESTIONS = 6;
/** Fewest characters typed before Mapbox is asked. */
export const MIN_QUERY = 3;
/** Longest text passed on. */
export const MAX_QUERY = 120;

/** Most suburbs (localities) of one answer whose postcode is looked up: each is one more call. */
export const MAX_LOCALITIES = 2;
/** Most postcodes of one answer whose suburb is looked up: each is one more call. */
export const MAX_POSTCODES = 3;

/** A query that is only digits (3 or 4, an Australian postcode or its start) is a postcode search. */
const POSTCODE_QUERY = /^\d{3,4}$/u;
export const isPostcodeQuery = (query: string): boolean => POSTCODE_QUERY.test(query.trim());

/**
 * Forward geocoding while the buyer types: street addresses and suburbs in the Market's country,
 * ranked towards `near` (the modal's pin) when given. A query of only digits searches postcodes
 * instead: the address and locality types never match a bare postcode.
 */
export function forwardUrl(token: string, country: string, query: string, near?: GeoPoint): string {
  const params = new URLSearchParams({
    q: query,
    country,
    types: isPostcodeQuery(query) ? 'postcode' : 'address,locality',
    autocomplete: 'true',
    limit: String(MAX_SUGGESTIONS),
    access_token: token,
  });
  // About 1 km is enough to rank by distance; a finer pin is not passed on.
  if (near) params.set('proximity', `${near.lng.toFixed(2)},${near.lat.toFixed(2)}`);
  return `${BASE}/forward?${params.toString()}`;
}

/**
 * Forward geocoding of street addresses only, while a seller types where the store is: a suburb is
 * no answer there, so nothing more has to be looked up for one.
 */
export function streetUrl(token: string, country: string, query: string): string {
  const params = new URLSearchParams({
    q: query,
    country,
    types: 'address',
    autocomplete: 'true',
    limit: String(MAX_SUGGESTIONS),
    access_token: token,
  });
  return `${BASE}/forward?${params.toString()}`;
}

/**
 * One street address a buyer or a seller is saving, asked with `permanent=true`:
 * Mapbox's terms let only a permanent answer be stored (john, 11 Nov 2026: the search itself
 * stays temporary; only the save pays the permanent rate).
 */
export function keepUrl(token: string, country: string, line: string): string {
  const params = new URLSearchParams({
    q: line,
    country,
    types: 'address',
    autocomplete: 'false',
    permanent: 'true',
    limit: '1',
    access_token: token,
  });
  return `${BASE}/forward?${params.toString()}`;
}

/**
 * The postcode at a point: a suburb (locality) answer carries none of its own. Asked at the
 * suburb's centre, so a suburb that spans several postcodes gets the central one; checkout checks
 * the delivery area again on the buyer's full address.
 */
export function postcodeUrl(token: string, country: string, point: GeoPoint): string {
  const params = new URLSearchParams({
    longitude: point.lng.toFixed(6),
    latitude: point.lat.toFixed(6),
    country,
    types: 'postcode',
    limit: '1',
    access_token: token,
  });
  return `${BASE}/reverse?${params.toString()}`;
}

/** The postcode of a reverse `types=postcode` answer, or '' when there is none. */
export function postcodeOf(body: unknown): string {
  const features = (body as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return '';
  const first = features[0] as
    { properties?: { feature_type?: unknown; name?: unknown } } | undefined;
  return first?.properties?.feature_type === 'postcode' ? text(first.properties.name) : '';
}

/** The suburb (locality) at a point: a postcode answer carries none of its own. */
export function localityUrl(token: string, country: string, point: GeoPoint): string {
  const params = new URLSearchParams({
    longitude: point.lng.toFixed(6),
    latitude: point.lat.toFixed(6),
    country,
    types: 'locality',
    limit: '1',
    access_token: token,
  });
  return `${BASE}/reverse?${params.toString()}`;
}

/** The suburb name of a reverse `types=locality` answer, or '' when there is none. */
export function localityOf(body: unknown): string {
  const features = (body as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return '';
  const first = features[0] as
    { properties?: { feature_type?: unknown; name?: unknown } } | undefined;
  return first?.properties?.feature_type === 'locality' ? text(first.properties.name) : '';
}

/** Reverse geocoding of a pin or the device location: the nearest street address. */
export function reverseUrl(token: string, country: string, point: GeoPoint): string {
  const params = new URLSearchParams({
    longitude: point.lng.toFixed(6),
    latitude: point.lat.toFixed(6),
    country,
    types: 'address',
    limit: '1',
    access_token: token,
  });
  return `${BASE}/reverse?${params.toString()}`;
}

interface Named {
  readonly name?: unknown;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * One Mapbox feature as a `Place`, or null when it lacks a suburb, a postcode or a position: the
 * header label and the delivery-area check need the suburb and the postcode. A Market whose
 * addresses carry no postcode therefore gets no results: onboarding such a Market needs another
 * area key first.
 */
export function placeOfFeature(
  feature: unknown,
  postcodeFound = '',
  suburbFound = '',
): Place | null {
  if (typeof feature !== 'object' || feature === null) return null;
  const properties = (feature as { properties?: unknown }).properties;
  if (typeof properties !== 'object' || properties === null) return null;
  const p = properties as {
    mapbox_id?: unknown;
    feature_type?: unknown;
    name?: unknown;
    coordinates?: { longitude?: unknown; latitude?: unknown };
    context?: {
      locality?: Named;
      place?: Named;
      postcode?: Named;
      region?: Named & { region_code?: unknown };
    };
  };
  const lng = p.coordinates?.longitude;
  const lat = p.coordinates?.latitude;
  if (typeof lng !== 'number' || typeof lat !== 'number') return null;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  const context = p.context ?? {};
  const region = text(context.region?.region_code) || text(context.region?.name);
  if (p.feature_type === 'postcode') {
    // A postcode: its own number, and the suburb looked up at its centre (or the one in context).
    const postcode = text(p.name);
    const suburb = text(suburbFound) || text(context.locality?.name) || text(context.place?.name);
    if (suburb === '' || postcode === '') return null;
    return {
      id: `${postcode}:${suburb}`,
      street: '',
      suburb,
      region,
      postcode,
      point: { lat, lng },
    };
  }
  if (p.feature_type === 'locality') {
    // A suburb: its own name, and the postcode looked up at its centre.
    const suburb = text(p.name);
    const postcode = text(postcodeFound);
    if (suburb === '' || postcode === '') return null;
    return {
      id: `${postcode}:${suburb}`,
      street: '',
      suburb,
      region,
      postcode,
      point: { lat, lng },
    };
  }
  const suburb = text(context.locality?.name) || text(context.place?.name);
  const postcode = text(context.postcode?.name);
  const id = text(p.mapbox_id);
  if (suburb === '' || postcode === '' || id === '') return null;
  return { id, street: text(p.name), suburb, region, postcode, point: { lat, lng } };
}

/** The features of an answer, or none. */
function featuresOf(body: unknown): readonly unknown[] {
  const features = (body as { features?: unknown } | null)?.features;
  return Array.isArray(features) ? features : [];
}

function pointOfType(feature: unknown, type: string): GeoPoint | null {
  const p = (feature as { properties?: Record<string, unknown> } | null)?.properties;
  if (p?.['feature_type'] !== type) return null;
  const c = p['coordinates'] as { longitude?: unknown; latitude?: unknown } | undefined;
  return typeof c?.latitude === 'number' && typeof c.longitude === 'number'
    ? { lat: c.latitude, lng: c.longitude }
    : null;
}

/**
 * The places of a forward answer with the first suburbs' postcodes looked up (`postcodeAt`, in
 * parallel; at most MAX_LOCALITIES calls). A suburb whose postcode is not found is left out.
 */
export async function placesWithPostcodes(
  body: unknown,
  postcodeAt: (point: GeoPoint) => Promise<string>,
  suburbAt: (point: GeoPoint) => Promise<string> = () => Promise.resolve(''),
): Promise<readonly Place[]> {
  const features = featuresOf(body);
  let localities = 0;
  let postcodeFeatures = 0;
  const found = await Promise.all(
    features.map(async (feature) => {
      const locality = pointOfType(feature, 'locality');
      if (locality !== null) {
        if (localities >= MAX_LOCALITIES) return { postcode: '', suburb: '' };
        localities += 1;
        return { postcode: await postcodeAt(locality).catch(() => ''), suburb: '' };
      }
      const area = pointOfType(feature, 'postcode');
      if (area !== null && postcodeFeatures < MAX_POSTCODES) {
        postcodeFeatures += 1;
        return { postcode: '', suburb: await suburbAt(area).catch(() => '') };
      }
      return { postcode: '', suburb: '' };
    }),
  );
  const places = dedupe(
    features.map((feature, i) => placeOfFeature(feature, found[i]?.postcode, found[i]?.suburb)),
  );
  // Suburbs first, then streets, each in Mapbox's order (towards the pin).
  return [...places.filter((p) => p.street === ''), ...places.filter((p) => p.street !== '')];
}

function dedupe(found: readonly (Place | null)[]): readonly Place[] {
  const seen = new Set<string>();
  const places: Place[] = [];
  for (const place of found) {
    if (place && !seen.has(place.id)) {
      seen.add(place.id);
      places.push(place);
    }
  }
  return places.slice(0, MAX_SUGGESTIONS);
}

/** The places of a Mapbox answer, in its order, without duplicates or incomplete features. */
export function placesOf(body: unknown): readonly Place[] {
  return dedupe(featuresOf(body).map((feature) => placeOfFeature(feature)));
}

/** A pin or device point, when both numbers are real coordinates. */
export function pointOf(lat: string | null, lng: string | null): GeoPoint | null {
  if (lat === null || lng === null || lat.trim() === '' || lng.trim() === '') return null;
  const point = { lat: Number(lat), lng: Number(lng) };
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
  if (Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180) return null;
  return point;
}
