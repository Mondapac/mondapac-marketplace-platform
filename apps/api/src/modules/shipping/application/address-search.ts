import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Population, Result } from '@mondapac/shared-kernel';
import type { AddressSearch, FoundPlace, FoundPlaces, GeoPoint } from './ports/address-search';
import type { AddressAsk, AddressSearchLimits } from './ports/address-search-limits';

// What the use cases of the address search share: the shape of an ask, the limits and the refusals.
// Nothing here is logged or stored: it is where a person lives.

export interface AddressSearchDependencies {
  readonly search: AddressSearch;
  readonly limits: AddressSearchLimits;
}

export type AddressSearchFailure =
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  | { readonly code: 'access.denied' }
  /** No token, or one that was taken away: the person types the address. */
  | { readonly code: 'shipping.address-search-off' }
  | { readonly code: 'shipping.address-search-throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'shipping.address-search-unavailable' };

/** Fewest characters typed before the service is asked, and the longest text passed on. */
export const MIN_ADDRESS_QUERY = 3;
export const MAX_ADDRESS_QUERY = 120;

const invalid = (path: string, code: string) =>
  err({ code: 'validation.failed', fields: [{ path, code }] } as const);

/** The typed text with single spaces; null when it is no text or too long. */
function textOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const query = value.replace(/\s+/gu, ' ').trim();
  return query.length > MAX_ADDRESS_QUERY ? null : query;
}

/** A text long enough to ask for. */
export function queryOf(value: unknown): Result<string, AddressSearchFailure> {
  const query = textOf(value);
  return query === null || query.length < MIN_ADDRESS_QUERY ? invalid('q', 'length') : ok(query);
}

/** Real coordinates, or null. */
function coordinatesOf(value: unknown): GeoPoint | null {
  if (typeof value !== 'object' || value === null) return null;
  const { lat, lng } = value as { readonly lat?: unknown; readonly lng?: unknown };
  return typeof lat === 'number' &&
    typeof lng === 'number' &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
    ? { lat, lng }
    : null;
}

export function pointOf(value: unknown): Result<GeoPoint, AddressSearchFailure> {
  const point = coordinatesOf(value);
  return point === null ? invalid('point', 'format') : ok(point);
}

/** The signed-in account that asks, of the population the use case serves. */
export function accountOf(
  { actor }: CallContext,
  population: Population,
): Result<string, AddressSearchFailure> {
  return actor.kind === 'authenticated' && actor.population === population
    ? ok(actor.accountId)
    : err({ code: 'access.denied' });
}

/** One counted ask of the service: its places, or why there are none. */
export async function counted(
  { search, limits }: AddressSearchDependencies,
  context: CallContext,
  ask: AddressAsk,
  who: string,
  run: () => Promise<FoundPlaces>,
): Promise<Result<readonly FoundPlace[], AddressSearchFailure>> {
  if (search.countryOf(context.market) === null)
    return err({ code: 'shipping.address-search-off' });
  const retryAfterSeconds = limits.take(ask, who);
  if (retryAfterSeconds !== null) {
    return err({ code: 'shipping.address-search-throttled', retryAfterSeconds });
  }
  const places = await run();
  return places === null ? err({ code: 'shipping.address-search-unavailable' }) : ok(places);
}

export interface SuggestInput {
  readonly q: unknown;
  /** The pin the buyer set; undefined or null: none. */
  readonly near?: unknown;
  /** Whom the request is counted for. */
  readonly client: string;
}

/** Addresses and suburbs for a buyer; a text too short to ask for has none. */
export function suggestPlaces(
  deps: AddressSearchDependencies,
  context: CallContext,
  input: SuggestInput,
): Promise<Result<readonly FoundPlace[], AddressSearchFailure>> {
  const query = textOf(input.q);
  if (query === null) return Promise.resolve(invalid('q', 'length'));
  const near = input.near === undefined || input.near === null ? null : coordinatesOf(input.near);
  if (near === null && input.near !== undefined && input.near !== null) {
    return Promise.resolve(invalid('near', 'format'));
  }
  if (query.length < MIN_ADDRESS_QUERY) return Promise.resolve(ok([]));
  return counted(deps, context, 'buyer-search', input.client, () =>
    // A suburb's postcode is one more paid request, counted like the search itself.
    deps.search.suggest(
      context.market,
      query,
      near,
      () => deps.limits.take('buyer-search', input.client) === null,
    ),
  );
}

/** The place nearest to a buyer's pin, at the pin and without the service's own id; null: none. */
export async function placeAtPin(
  deps: AddressSearchDependencies,
  context: CallContext,
  value: unknown,
  who: string,
): Promise<Result<FoundPlace | null, AddressSearchFailure>> {
  const point = pointOf(value);
  if (!point.ok) return point;
  const found = await counted(deps, context, 'buyer-search', who, () =>
    deps.search.nearest(context.market, point.value),
  );
  if (!found.ok) return found;
  const place = found.value[0];
  return ok(
    place === undefined
      ? null
      : { ...place, id: `${place.postcode}:${place.suburb}`, point: point.value },
  );
}
