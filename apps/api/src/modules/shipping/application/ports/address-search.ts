import type { MarketContext } from '@mondapac/shared-kernel';

/** A point on the map (WGS 84 degrees). */
export interface GeoPoint {
  readonly lat: number;
  readonly lng: number;
}

/** An address or a suburb the search found. */
export interface FoundPlace {
  readonly id: string;
  /** The street part ("12 Example Street"); empty for a suburb. */
  readonly street: string;
  readonly suburb: string;
  /** The state or region as written in an address ("QLD"). */
  readonly region: string;
  readonly postcode: string;
  readonly point: GeoPoint;
}

/** Most places of one answer. */
export const MAX_SUGGESTIONS = 6;

/** What was found, best first; null when the search service gave no answer. */
export type FoundPlaces = readonly FoundPlace[] | null;

/**
 * The outside service that knows street addresses. It gets the typed text, a point and the Market's
 * country, never who asks. Only the answer of `storable` may be stored (the service's terms).
 */
export interface AddressSearch {
  /** The country searched for the Market (ISO 3166-1 alpha-2, lower case); null: there is no search. */
  countryOf(market: MarketContext): string | null;
  /**
   * Street addresses and suburbs matching a text, ranked towards `near`. `mayAskMore` is asked before
   * each further paid request the answer needs; a place that needed a refused one is left out.
   */
  suggest(
    market: MarketContext,
    query: string,
    near: GeoPoint | null,
    mayAskMore: () => boolean,
  ): Promise<FoundPlaces>;
  /** Street addresses alone. */
  streets(market: MarketContext, query: string): Promise<FoundPlaces>;
  /** The street address nearest to a point. */
  nearest(market: MarketContext, point: GeoPoint): Promise<FoundPlaces>;
  /** One written address, asked in the form that may be stored. */
  storable(market: MarketContext, line: string): Promise<FoundPlaces>;
}

export const ADDRESS_SEARCH = Symbol('ADDRESS_SEARCH');
