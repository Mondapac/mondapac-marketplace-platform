import { Logger } from '@nestjs/common';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { Connections } from '../../../platform/connections/connections';
import type {
  AddressSearch,
  FoundPlace,
  FoundPlaces,
  GeoPoint,
} from '../application/ports/address-search';
import {
  forwardUrl,
  keepUrl,
  localityOf,
  localityUrl,
  placesOf,
  placesWithPostcodes,
  postcodeOf,
  postcodeUrl,
  reverseUrl,
  streetUrl,
} from './mapbox-geocoding';

const TIMEOUT_MS = 4000;
const COUNTRY = /^[a-z]{2}$/;

/** `fetch`, narrowed to what a search sends. */
export type MapboxFetch = (
  url: string,
  init: {
    readonly headers: Readonly<Record<string, string>>;
    readonly redirect: 'error';
    readonly signal: AbortSignal;
  },
) => Promise<Response>;

interface Access {
  readonly token: string;
  readonly country: string;
}

/**
 * {@link AddressSearch} on Mapbox Geocoding, with the search token of Settings > Connections (ADR-0080;
 * the server's own until one was saved there). The token is asked for on every search and never kept,
 * so a removed one stops at once. A URL holds the token and the address: a log line names the ask and
 * how it ended, nothing else.
 */
export class MapboxAddressSearch implements AddressSearch {
  readonly #logger = new Logger('MapboxAddressSearch');

  constructor(
    private readonly connections: Connections,
    /** The country of the Market's own addresses; undefined where it has no address book. */
    private readonly addressCountryOf: (market: MarketContext) => string | undefined,
    private readonly fetchImpl: MapboxFetch = (url, init) => fetch(url, init),
  ) {}

  countryOf(market: MarketContext): string | null {
    return this.#accessOf(market)?.country ?? null;
  }

  async suggest(
    market: MarketContext,
    query: string,
    near: GeoPoint | null,
    mayAskMore: () => boolean,
  ): Promise<FoundPlaces> {
    const access = this.#accessOf(market);
    if (access === null) return null;
    const { token, country } = access;
    const answer = await this.#ask('search', forwardUrl(token, country, query, near ?? undefined));
    if (answer === null) return null;
    return placesWithPostcodes(
      answer.body,
      async (point) => {
        if (!mayAskMore()) return '';
        const found = await this.#ask('postcode', postcodeUrl(token, country, point));
        return found === null ? '' : postcodeOf(found.body);
      },
      async (point) => {
        if (!mayAskMore()) return '';
        const found = await this.#ask('suburb', localityUrl(token, country, point));
        return found === null ? '' : localityOf(found.body);
      },
    );
  }

  async streets(market: MarketContext, query: string): Promise<FoundPlaces> {
    return onlyStreets(
      await this.#places(market, 'streets', ({ token, country }) =>
        streetUrl(token, country, query),
      ),
    );
  }

  nearest(market: MarketContext, point: GeoPoint): Promise<FoundPlaces> {
    return this.#places(market, 'nearest', ({ token, country }) =>
      reverseUrl(token, country, point),
    );
  }

  async storable(market: MarketContext, line: string): Promise<FoundPlaces> {
    return onlyStreets(
      await this.#places(market, 'storable', ({ token, country }) => keepUrl(token, country, line)),
    );
  }

  #accessOf(market: MarketContext): Access | null {
    const country = this.addressCountryOf(market)?.toLowerCase();
    if (country === undefined || !COUNTRY.test(country)) return null;
    const key = this.connections.stateOf(market.marketId, 'mapbox-search');
    return key.source === 'none' ? null : { token: key.values.get('token'), country };
  }

  async #places(
    market: MarketContext,
    ask: string,
    urlOf: (access: Access) => string,
  ): Promise<FoundPlaces> {
    const access = this.#accessOf(market);
    const answer = access === null ? null : await this.#ask(ask, urlOf(access));
    return answer === null ? null : placesOf(answer.body);
  }

  async #ask(ask: string, url: string): Promise<{ readonly body: unknown } | null> {
    try {
      const response = await this.fetchImpl(url, {
        headers: { accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        await response.body?.cancel();
        const line = { msg: 'shipping.address-search.refused', ask, status: response.status };
        // A refused token fails every search until an admin replaces it (Settings > Connections).
        if (response.status === 401 || response.status === 403) this.#logger.error(line);
        else this.#logger.warn(line);
        return null;
      }
      return { body: await response.json() };
    } catch (error) {
      // The error's own text can quote the URL.
      this.#logger.warn({
        msg: 'shipping.address-search.failed',
        ask,
        error: error instanceof Error ? error.name : 'unknown',
      });
      return null;
    }
  }
}

const onlyStreets = (places: FoundPlaces): FoundPlaces =>
  places?.filter((place: FoundPlace) => place.street !== '') ?? null;
