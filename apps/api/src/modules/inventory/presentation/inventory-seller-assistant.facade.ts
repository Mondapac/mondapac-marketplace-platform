import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import {
  MAX_LIST_OFFERS,
  type ViewOffersStock,
} from '../application/use-cases/view-offers-stock.use-case';
import {
  MAX_LOW_STOCK_PAGE,
  type ListLowStock,
} from '../application/use-cases/list-low-stock.use-case';
import {
  SELLER_ASSISTANT_LOW_STOCK_SCAN_MAX,
  type InventorySellerAssistantFacade,
  type SellerAssistantOfferStock,
} from '../contracts/inventory-seller-assistant.facade';

/** Passes the caller's `CallContext` unchanged to the seller's own use case, so the gate runs. */
export class InventorySellerAssistantFacadeImplementation implements InventorySellerAssistantFacade {
  constructor(
    private readonly view: ViewOffersStock,
    private readonly lowStock: Pick<ListLowStock, 'execute'>,
  ) {}

  async ownLowStockCounts(
    context: CallContext,
  ): ReturnType<InventorySellerAssistantFacade['ownLowStockCounts']> {
    let low = 0;
    let out = 0;
    let cursor: string | null = null;
    for (;;) {
      const read = await this.lowStock.execute(context, {
        limit: MAX_LOW_STOCK_PAGE,
        ...(cursor === null ? {} : { cursor }),
      });
      if (!read.ok) {
        return err(
          read.error.code === 'access.denied'
            ? { code: 'access.denied' }
            : { code: 'inventory.unavailable' },
        );
      }
      for (const item of read.value.items) {
        if (item.status === 'out') out += 1;
        else low += 1;
      }
      cursor = read.value.nextCursor;
      if (cursor === null) return ok({ low, out, capped: false });
      if (low + out >= SELLER_ASSISTANT_LOW_STOCK_SCAN_MAX) return ok({ low, out, capped: true });
    }
  }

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
