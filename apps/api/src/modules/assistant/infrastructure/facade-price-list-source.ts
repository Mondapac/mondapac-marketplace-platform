import { err, ok } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { CatalogSellerAssistantFacade } from '../../catalog';
import type { InventorySellerAssistantFacade } from '../../inventory';
import type { PricingSellerAssistantFacade } from '../../pricing';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { OwnOfferValues, PriceListSource } from '../application/ports/price-list-source';

/**
 * {@link PriceListSource} over catalog's seller-assistant facade (which runs the seller's own use
 * cases with the caller's `CallContext` unchanged), pricing's and inventory's seller-assistant
 * reads (the same), and the Market registry for the currency.
 */
export class FacadePriceListSource implements PriceListSource {
  constructor(
    private readonly catalog: CatalogSellerAssistantFacade,
    private readonly markets: Pick<MarketRegistry, 'get'>,
    private readonly pricing: PricingSellerAssistantFacade,
    private readonly inventory: InventorySellerAssistantFacade,
  ) {}

  readTable: PriceListSource['readTable'] = (bytes, maxRows) =>
    this.catalog.readTable(bytes, maxRows);

  matchProducts: PriceListSource['matchProducts'] = (context, query) =>
    this.catalog.matchProducts(context, query);

  matchOwnSkus: PriceListSource['matchOwnSkus'] = (context, skus) =>
    this.catalog.matchOwnSkus(context, skus);

  ownOfferValues: PriceListSource['ownOfferValues'] = async (context, offerIds) => {
    if (offerIds.length === 0) return ok([]);
    // A part the seller may not read is left out, not a failure: the row then has no suggestion
    // for that value (the use-case gates of pricing and inventory decide, not this code).
    const prices = await this.pricing.ownRegularPrices(context, offerIds);
    if (!prices.ok && prices.error.code !== 'access.denied') {
      return err({ code: 'catalog.unavailable' });
    }
    const stock = await this.inventory.ownStock(context, offerIds);
    if (!stock.ok && stock.error.code !== 'access.denied') {
      return err({ code: 'catalog.unavailable' });
    }
    const priceOf = new Map(prices.ok ? prices.value.offers.map((o) => [o.offerId, o]) : []);
    const stockOf = new Map(stock.ok ? stock.value.offers.map((o) => [o.offerId, o]) : []);
    const out: OwnOfferValues[] = [];
    for (const offerId of new Set(offerIds)) {
      const price = priceOf.get(offerId);
      const lines = stockOf.get(offerId);
      // The Offer is the seller's own when at least one read knows it.
      if (price === undefined && lines === undefined) continue;
      const variantIds = new Set([
        ...(price?.variants.map((v) => v.variantId) ?? []),
        ...(lines?.lines.map((l) => l.variantId) ?? []),
      ]);
      out.push({
        offerId,
        priceReadable: prices.ok,
        stockReadable: stock.ok,
        variants: [...variantIds].map((variantId) => {
          const p = price?.variants.find((v) => v.variantId === variantId);
          return {
            variantId,
            priceOpen: p !== undefined && !p.retired,
            regularMinor: p?.regularMinor ?? null,
            seriesVersion: p?.seriesVersion ?? null,
            stock: (lines?.lines ?? [])
              .filter((l) => l.variantId === variantId && !l.retired)
              .map((l) => ({ sourceId: l.sourceId, onHand: l.onHand, version: l.version })),
          };
        }),
      });
    }
    return ok(out);
  };

  selectOwnOffers: PriceListSource['selectOwnOffers'] = async (context, query, max) => {
    const read = await this.catalog.selectOwnOffers(context, query, max);
    if (read.ok) return ok(read.value);
    return err(
      read.error.code === 'access.denied'
        ? { code: 'access.denied' }
        : { code: 'catalog.unavailable' },
    );
  };

  currencyOf(market: MarketContext): string {
    return this.markets.get(market.marketId).defaultCurrency;
  }
}
