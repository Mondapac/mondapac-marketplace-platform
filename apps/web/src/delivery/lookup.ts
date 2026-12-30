import type {
  DeliveryAreaAnswer,
  DeliveryLocatorSource,
  GeoPoint,
  Place,
} from '../storefront/types.ts';
import { call } from '../account/customer-api.ts';
import type { DeliverTo } from './deliver-to.ts';
import { addressLine } from './geo.ts';

/**
 * The address lookup behind the Deliver to modal. `liveLookup` asks the API
 * (its address search is Mapbox) and its delivery area; `typedLookup` asks only the delivery area,
 * while no address search is connected and the buyer types suburb and postcode; `sampleLookup`
 * answers from sample places without an API (local demo, tests, CI).
 */
export interface AddressLookup {
  /** Addresses and suburbs matching what the buyer typed, best first (closer to `near` first). */
  search(query: string, near?: GeoPoint): Promise<readonly Place[]>;
  /** The suburb at a point (reverse geocoding), or null when there is none. */
  suburbAt(point: GeoPoint): Promise<Place | null>;
  /**
   * The street address nearest to a point, for a signed-in buyer adding an address at checkout;
   * its street is empty when only the suburb is known, and null when nothing was found.
   */
  addressAt(point: GeoPoint): Promise<Place | null>;
  /** The suburb a buyer chose before (a guest keeps only its name and postcode). */
  locate(area: DeliverTo): Promise<Place | null>;
  /**
   * Whether the Market delivers to a postcode, or null when nobody could say: the modal then
   * previews with the area's boundary, and checkout checks again before it takes an order.
   */
  delivers(postcode: string): Promise<boolean | null>;
  /**
   * The street address to save in the address book, asked again so it may be stored (Mapbox's
   * permanent answer), or null when it could not be.
   */
  keep(place: Place): Promise<Place | null>;
}

const MAX_RESULTS = 6;

/** The stubbed lookup: every word typed must appear in the address. */
export function sampleLookup(
  source: Pick<DeliveryLocatorSource, 'addresses' | 'suburbs'>,
): AddressLookup {
  const nearest = (places: readonly Place[], point: GeoPoint): Place | null => {
    let best: Place | null = null;
    let distance = Infinity;
    for (const place of places) {
      const d = (place.point.lat - point.lat) ** 2 + (place.point.lng - point.lng) ** 2;
      if (d < distance) {
        distance = d;
        best = place;
      }
    }
    return best;
  };
  return {
    search(query) {
      const words = query
        .toLowerCase()
        .split(/[\s,]+/)
        .filter(Boolean);
      if (words.length === 0) return Promise.resolve([]);
      const found = source.addresses.filter((place) => {
        const line = addressLine(place).toLowerCase();
        return words.every((word) => line.includes(word));
      });
      return Promise.resolve(found.slice(0, MAX_RESULTS));
    },
    suburbAt(point) {
      return Promise.resolve(nearest(source.suburbs, point));
    },
    addressAt(point) {
      const place = nearest(source.addresses, point);
      return Promise.resolve(place && { ...place, point });
    },
    locate({ suburb, postcode }) {
      const name = suburb.toLowerCase();
      const same = source.suburbs.filter((s) => s.postcode === postcode);
      return Promise.resolve(
        same.find((s) => s.suburb.toLowerCase().startsWith(name)) ?? same[0] ?? null,
      );
    },
    delivers() {
      return Promise.resolve(null);
    },
    keep(place) {
      // Sample places are ours to keep.
      return Promise.resolve(place);
    },
  };
}

/** Fewest characters typed before the API is asked (it answers nothing below that). */
export const MIN_QUERY = 3;

/** How long typing must pause before the live search asks (each ask is a paid request). */
export const SEARCH_PAUSE_MS = 250;

interface LiveDeps {
  /** Checkout's server action `deliveryAreaFor`. */
  readonly area: (postcode: string) => Promise<DeliveryAreaAnswer>;
}

function isPlace(value: unknown): value is Place {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as Record<string, unknown>;
  const point = p['point'] as Record<string, unknown> | undefined;
  return (
    typeof p['id'] === 'string' &&
    typeof p['street'] === 'string' &&
    typeof p['suburb'] === 'string' &&
    typeof p['region'] === 'string' &&
    typeof p['postcode'] === 'string' &&
    typeof point?.['lat'] === 'number' &&
    typeof point['lng'] === 'number'
  );
}

/** Why a live search has no list: too many searches from this buyer, or the search failed. */
export class SearchProblem extends Error {
  constructor(readonly kind: 'throttled' | 'failed') {
    super(`address search ${kind}`);
  }
}

/** Asks the API's address search. A POST: an address never lands in an access log. */
async function ask<T>(
  what: 'places' | 'suburb' | 'address' | 'keep',
  body: object,
  read: (json: Record<string, unknown>) => T,
): Promise<T> {
  const answer = await call('POST', `shipping/address-search/${what}`, body, read);
  if (answer.kind === 'ok') return answer.value;
  throw new SearchProblem(answer.kind === 'throttled' ? 'throttled' : 'failed');
}

const placeOf = ({ place }: Record<string, unknown>): Place | null =>
  isPlace(place) ? place : null;

/**
 * The live lookup: the API's address search and its delivery area. `search` rejects with a
 * SearchProblem when it could not search, so the modal says so instead of "No match"; a failed
 * reverse lookup or locate answers null and the modal keeps the place found before.
 */
export function liveLookup(deps: LiveDeps): AddressLookup {
  let pause: ReturnType<typeof setTimeout> | undefined;
  const search = (query: string, near?: GeoPoint): Promise<readonly Place[]> =>
    ask(
      'places',
      {
        q: query,
        // About 1 km is enough to rank by distance; a finer pin is not passed on.
        ...(near && {
          near: { lat: Number(near.lat.toFixed(2)), lng: Number(near.lng.toFixed(2)) },
        }),
      },
      ({ places }) => (Array.isArray(places) ? places.filter(isPlace) : []),
    );
  const placeAt = ({ lat, lng }: GeoPoint, what: 'suburb' | 'address'): Promise<Place | null> =>
    ask(what, { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) }, placeOf).catch(
      () => null,
    );
  return {
    search(query, near) {
      clearTimeout(pause);
      // Only the last call of a typing burst asks; the earlier ones never answer, and the modal's
      // ticket already ignores them.
      return new Promise((resolve, reject) => {
        pause = setTimeout(() => void search(query, near).then(resolve, reject), SEARCH_PAUSE_MS);
      });
    },
    suburbAt: (point) => placeAt(point, 'suburb'),
    addressAt: (point) => placeAt(point, 'address'),
    async locate({ suburb, postcode }) {
      const name = suburb.toLowerCase();
      const found = await search(`${suburb} ${postcode}`).catch(() => []);
      const place =
        found.find((p) => p.postcode === postcode && p.suburb.toLowerCase() === name) ??
        found.find((p) => p.postcode === postcode);
      // Only the suburb was kept: answer the suburb, not the street address Mapbox matched.
      return place ? { ...place, id: `${place.postcode}:${place.suburb}`, street: '' } : null;
    },
    async keep(place) {
      const kept = await ask('keep', { q: addressLine(place) }, placeOf).catch(() => null);
      return kept !== null && kept.street !== '' ? kept : null;
    },
    delivers: (postcode) => deliversOf(deps, postcode),
  };
}

/** The API's yes or no for a postcode; null when it did not say. */
async function deliversOf({ area }: LiveDeps, postcode: string): Promise<boolean | null> {
  try {
    const { kind } = await area(postcode);
    return kind === 'in' ? true : kind === 'out' ? false : null;
  } catch {
    return null;
  }
}

/** The API is on but no address search is connected: nothing is looked up, the area is asked. */
export function typedLookup(deps: LiveDeps): AddressLookup {
  return {
    search: () => Promise.resolve([]),
    suburbAt: () => Promise.resolve(null),
    addressAt: () => Promise.resolve(null),
    locate: () => Promise.resolve(null),
    keep: () => Promise.resolve(null),
    delivers: (postcode) => deliversOf(deps, postcode),
  };
}
