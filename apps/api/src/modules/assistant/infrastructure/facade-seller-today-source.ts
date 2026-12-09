import { err, ok } from '@mondapac/shared-kernel';
import type { CatalogSellerAssistantFacade } from '../../catalog';
import type { InventorySellerAssistantFacade } from '../../inventory';
import type { SellerTodaySource } from '../application/ports/seller-today';

/**
 * {@link SellerTodaySource} over catalog's and inventory's seller-assistant facades: the seller's own
 * Offers list and own low-stock list, through their own use cases with the caller's `CallContext`
 * unchanged, so each module's permission and ownership checks decide what is counted.
 */
export class FacadeSellerTodaySource implements SellerTodaySource {
  constructor(
    private readonly catalog: CatalogSellerAssistantFacade,
    private readonly inventory: InventorySellerAssistantFacade,
  ) {}

  facts: SellerTodaySource['facts'] = async (context) => {
    const offers = await this.catalog.ownTodayOffers(context);
    if (!offers.ok && offers.error.code !== 'access.denied') {
      return err({ code: 'unavailable' });
    }
    const stock = await this.inventory.ownLowStockCounts(context);
    if (!stock.ok && stock.error.code !== 'access.denied') {
      return err({ code: 'unavailable' });
    }
    return ok({
      offers: offers.ok
        ? {
            drafts: offers.value.drafts,
            inReview: offers.value.inReview,
            changesNeeded: offers.value.changesNeeded,
            badgePaused: offers.value.badgePaused,
            capped: offers.value.offSaleCapped,
          }
        : null,
      stock: stock.ok ? { ...stock.value } : null,
    });
  };
}
