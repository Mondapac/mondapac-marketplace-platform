import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import type {
  AddressFormats,
  ConfiguredArea,
  DraftServiceArea,
  OnboardingAreas,
  ServiceAreas,
  TimezoneResolver,
} from '../application/ports/seller-market-formats';
import type { AddressFormatSpec } from '../domain/address';
import type { RegionZones } from '../domain/zone';

/**
 * `AddressFormat` and `TimezoneResolver` (sellers design 4.2) on the `sellers` section of the
 * Market's configuration, validated and frozen at boot (`market-config.ts`: the postcode pattern
 * grammar, the region list, each region's `{ default, selectable }` checked against the runtime
 * zone database). One adapter serves every Market: the format is data, not code. A Market this
 * Region Stack does not host throws (`MarketNotHostedError`); a Market without a `sellers`
 * section answers null, never another Market's values.
 */
export class MarketConfigSellerFormats implements AddressFormats, TimezoneResolver {
  readonly #formats = new Map<string, AddressFormatSpec>();

  constructor(private readonly markets: MarketRegistry) {}

  formatOf(market: MarketContext): AddressFormatSpec | null {
    const sellers = this.markets.get(market.marketId).sellers;
    if (sellers === undefined) return null;
    const known = this.#formats.get(market.marketId);
    if (known !== undefined) return known;
    const { address } = sellers;
    const format: AddressFormatSpec = Object.freeze({
      fields: Object.freeze(
        address.fields.map(({ key, labelKey, required, maxLength }) =>
          Object.freeze({ key, labelKey, required, maxLength }),
        ),
      ),
      postcodeField: address.postcodeField,
      regionField: address.regionField ?? null,
      postcodePattern: address.postcodePattern,
      regions: Object.freeze([...address.regions]),
    });
    this.#formats.set(market.marketId, format);
    return format;
  }

  zonesOf(market: MarketContext, region: string | null): RegionZones | null {
    const sellers = this.markets.get(market.marketId).sellers;
    if (sellers === undefined || region === null) return null;
    const byRegion = sellers.timezones.byRegion;
    // An own property only: a region name never reaches `Object.prototype`.
    if (!Object.hasOwn(byRegion, region)) return null;
    const zones = byRegion[region]!;
    return { default: zones.default, selectable: [...zones.selectable] };
  }
}

/**
 * {@link ServiceAreas} and {@link OnboardingAreas} on the platform ServiceArea reader (design 4.3;
 * ADR-0060 decision 2): read from the store on every question, in the caller's unit when one is
 * open. `areaFor`, `all` and `configured` throw on a read error; `openCodes` answers none and
 * `nameOf` null (fail closed: no area is taken as open, a name falls back).
 */
export class DirectoryServiceAreas implements ServiceAreas, OnboardingAreas {
  constructor(private readonly reader: ServiceAreaReader) {}

  async areaFor(market: MarketContext, postcode: string): Promise<DraftServiceArea | null> {
    return (await this.lookup(market))(postcode);
  }

  async lookup(market: MarketContext): Promise<(postcode: string) => DraftServiceArea | null> {
    const directory = await this.reader.directoryOf(market);
    return (postcode) => {
      const area = directory.areaFor(market.marketId, postcode);
      return area === undefined
        ? null
        : { code: area.code, sellerOnboardingEnabled: area.sellerOnboardingEnabled };
    };
  }

  async openCodes(market: MarketContext): Promise<readonly string[]> {
    try {
      return (await this.reader.directoryOf(market))
        .areasOf(market.marketId)
        .filter((area) => area.sellerOnboardingEnabled)
        .map((area) => area.code);
    } catch {
      return [];
    }
  }

  async all(
    market: MarketContext,
  ): Promise<readonly { readonly code: string; readonly name: string }[]> {
    return (await this.reader.directoryOf(market))
      .areasOf(market.marketId)
      .map((area) => ({ code: area.code, name: area.names['en'] ?? area.code }));
  }

  async configured(market: MarketContext): Promise<readonly ConfiguredArea[]> {
    return (await this.reader.directoryOf(market)).areasOf(market.marketId).map((area) => ({
      code: area.code,
      region: area.region,
      names: area.names,
      sellerOnboardingEnabled: area.sellerOnboardingEnabled,
      deliveryEnabled: area.deliveryEnabled,
    }));
  }

  async namesOf(market: MarketContext): Promise<ReadonlyMap<string, string>> {
    try {
      const names = new Map<string, string>();
      for (const area of (await this.reader.directoryOf(market)).areasOf(market.marketId)) {
        const name = area.names['en'];
        if (name !== undefined) names.set(area.code, name);
      }
      return names;
    } catch {
      return new Map();
    }
  }

  async nameOf(market: MarketContext, code: string): Promise<string | null> {
    try {
      const areas = (await this.reader.directoryOf(market)).areasOf(market.marketId);
      return areas.find((entry) => entry.code === code)?.names['en'] ?? null;
    } catch {
      return null;
    }
  }
}
