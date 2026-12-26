import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketMapFiles } from '../../../platform/market-config/market-map-files';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import { regionOfPostcode } from '../../../platform/market-config/postcode-regions';
import type { ServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import type { SellerMapMarket, SellerMapSource } from '../application/ports/seller-map-source';
import { MapGeography } from '../domain/seller-map-geography';

type Text = Readonly<Record<string, string>>;
/** English is required in every text of the section, and is what the panels show. */
const english = (text: Text): string => text['en'] ?? '';

/** {@link SellerMapSource} on the Market configuration, its map file and the live service areas. */
export class MarketSellerMapSource implements SellerMapSource {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly files: MarketMapFiles,
    private readonly areas: ServiceAreaReader,
  ) {}

  async of(market: MarketContext): Promise<SellerMapMarket | null> {
    const { sellerMap, shipping } = this.markets.get(market.marketId);
    if (sellerMap === undefined) return null;
    const file = this.files.of(market.marketId);
    const directory = await this.areas.directoryOf(market);
    const { regions, councilLabel } = sellerMap;
    const councilNames = councilLabel === undefined ? undefined : file?.councils;
    const councils = councilNames !== undefined && councilNames.size > 0;
    return {
      settings: {
        countryName: english(sellerMap.countryName),
        regionLabel: regions === undefined ? null : english(regions.label),
        regionNames: new Map(
          Object.entries(regions?.names ?? {}).map(([code, name]) => [code, english(name)]),
        ),
        councilLabel: councils && councilLabel !== undefined ? english(councilLabel) : null,
        councilNames: councils ? councilNames : new Map(),
        postcodeLabel: english(sellerMap.postcodeLabel),
        coverage: sellerMap.coverage,
        mapboxEnabled: sellerMap.mapboxEnabled,
      },
      geography: new MapGeography({
        regionCodes: Object.keys(shipping?.postcodeRegions ?? {}),
        regionOf: (postcode) => regionOfPostcode(shipping?.postcodeRegions, postcode),
        areaCodes: directory.areasOf(market.marketId).map(({ code }) => code),
        areaOf: (postcode) => directory.areaFor(market.marketId, postcode)?.code ?? null,
        councils,
        postcodes: file?.postcodes ?? new Map(),
      }),
    };
  }
}
