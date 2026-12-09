import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import {
  MAX_LIST_OFFERS,
  type ViewOffersStock,
} from '../application/use-cases/view-offers-stock.use-case';
import type {
  InventorySellerAssistantFacade,
  SellerAssistantOfferStock,
} from '../contracts/inventory-seller-assistant.facade';

/** Passes the caller's `CallContext` unchanged to the seller's own use case, so the gate runs. */
export class InventorySellerAssistantFacadeImplementation implements InventorySellerAssistantFacade {
  constructor(private readonly view: ViewOffersStock) {}

  async ownStock(
    context: CallContext,
    offerIds: readonly string[],
  ): ReturnType<InventorySellerAssistantFacade['ownStock']> {
    const unique = [...new Set(offerIds)];
    const offers: SellerAssistantOfferStock[] = [];
    for (let start = 0; start < unique.length; start += MAX_LIST_OFFERS) {
      const read = await this.view.execute(context, {
        offerIds: unique.slice(start, start + MAX_LIST_OFFERS).join(','),
      });
      if (!read.ok) {
        // A seller with no stock locations yet simply has no stock lines to compare with.
        if (read.error.code === 'inventory.not-ready') return ok({ offers: [] });
        return err(
          read.error.code === 'access.denied'
            ? { code: 'access.denied' }
            : { code: 'inventory.unavailable' },
        );
      }
      for (const offer of read.value.offers) {
        offers.push({
          offerId: offer.offerId,
          lines: offer.variants.flatMap((variant) =>
            variant.sources.map((cell) => ({
              variantId: variant.variantId,
              sourceId: cell.sourceId,
              onHand: cell.onHand,
              version: cell.version,
              retired: cell.retired,
            })),
          ),
        });
      }
    }
    return ok({ offers });
  }
}
