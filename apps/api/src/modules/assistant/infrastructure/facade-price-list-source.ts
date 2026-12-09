import type { MarketContext } from '@mondapac/shared-kernel';
import type { CatalogSellerAssistantFacade } from '../../catalog';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { PriceListSource } from '../application/ports/price-list-source';

/**
 * {@link PriceListSource} over catalog's seller-assistant facade (which runs the seller's own use
 * cases with the caller's `CallContext` unchanged) and the Market registry for the currency.
 */
export class FacadePriceListSource implements PriceListSource {
  constructor(
    private readonly catalog: CatalogSellerAssistantFacade,
    private readonly markets: Pick<MarketRegistry, 'get'>,
  ) {}

  readTable: PriceListSource['readTable'] = (bytes, maxRows) =>
    this.catalog.readTable(bytes, maxRows);

  matchProducts: PriceListSource['matchProducts'] = (context, query) =>
    this.catalog.matchProducts(context, query);

  matchOwnSkus: PriceListSource['matchOwnSkus'] = (context, skus) =>
    this.catalog.matchOwnSkus(context, skus);

  currencyOf(market: MarketContext): string {
    return this.markets.get(market.marketId).defaultCurrency;
  }
}
