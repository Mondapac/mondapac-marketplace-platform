import {
  MAX_SUGGESTIONS,
  type FoundPlace,
  type GeoPoint,
} from '../application/ports/address-search';

// Mapbox Geocoding (v6), chosen by john on 20 Oct 2026: the request URLs and the mapping of an answer
// to `FoundPlace`. Pure functions. A URL carries the token and what was typed: never log one.

const BASE = 'https://api.mapbox.com/search/geocode/v6';

/** Most suburbs (localities) of one answer whose postcode is looked up: each is one more call. */
export const MAX_LOCALITIES = 2;
/** Most postcodes of one answer whose suburb is looked up: each is one more call. */
export const MAX_POSTCODES = 3;

/** A query that is only digits (3 or 4, an Australian postcode or its start) is a postcode search. */
const POSTCODE_QUERY = /^\d{3,4}$/u;
export const isPostcodeQuery = (query: string): boolean => POSTCODE_QUERY.test(query.trim());

/**
 * Forward geocoding while a buyer types: street addresses and suburbs in the Market's country,
 * ranked towards `near` (the buyer's pin) when given. A query of only digits searches postcodes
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
 * One Mapbox feature as a `FoundPlace`, or null when it lacks a suburb, a postcode or a position: the
 * header label and the delivery-area check need the suburb and the postcode. A Market whose
 * addresses carry no postcode therefore gets no results: onboarding such a Market needs another
 * area key first.
 */
export function placeOfFeature(
  feature: unknown,
  postcodeFound = '',
  suburbFound = '',
): FoundPlace | null {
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
): Promise<readonly FoundPlace[]> {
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

function dedupe(found: readonly (FoundPlace | null)[]): readonly FoundPlace[] {
  const seen = new Set<string>();
  const places: FoundPlace[] = [];
  for (const place of found) {
    if (place && !seen.has(place.id)) {
      seen.add(place.id);
      places.push(place);
    }
  }
  return places.slice(0, MAX_SUGGESTIONS);
}

/** The places of a Mapbox answer, in its order, without duplicates or incomplete features. */
export function placesOf(body: unknown): readonly FoundPlace[] {
  return dedupe(featuresOf(body).map((feature) => placeOfFeature(feature)));
}
