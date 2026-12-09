import type { CallContext, Result } from '@mondapac/shared-kernel';

/** One stock line of an own Offer: a Variant at one location. */
export interface SellerAssistantStockLine {
  readonly variantId: string;
  readonly sourceId: string;
  readonly onHand: number;
  /** What a stock write needs as `expectedVersion`; null when the line has no level yet. */
  readonly version: number | null;
  readonly retired: boolean;
}

export interface SellerAssistantOfferStock {
  readonly offerId: string;
  readonly lines: readonly SellerAssistantStockLine[];
}

/** The most sell units the Today read looks through (5 pages of 100); more is "N or more". */
export const SELLER_ASSISTANT_LOW_STOCK_SCAN_MAX = 500;

/** The seller's sell units running low or out of stock, for the Today card: counts only. */
export interface SellerAssistantLowStockCounts {
  readonly low: number;
  readonly out: number;
  /** True when the scan stopped at {@link SELLER_ASSISTANT_LOW_STOCK_SCAN_MAX}: counts are "or more". */
  readonly capped: boolean;
}

export type SellerAssistantStockFailure =
  { readonly code: 'access.denied' } | { readonly code: 'inventory.unavailable' };

/**
 * The READ the seller assistant needs from `inventory` (seller assistant phase 1, PR 6): the stock
 * level and version of the seller's own Offers, through the seller panel's own use case
 * (`inventory.view-offers-stock`, permission `inventory.stock.view`) with the caller's
 * `CallContext` unchanged. An Offer that is not the seller's is left out.
 */
export interface InventorySellerAssistantFacade {
  /**
   * How many of the seller's sell units are low or out of stock now, through the seller dashboard's
   * own use case (`inventory.list-low-stock`, permission `inventory.stock.view`) with the caller's
   * `CallContext` unchanged. A seller with no stock locations yet has none.
   */
  ownLowStockCounts(
    context: CallContext,
  ): Promise<Result<SellerAssistantLowStockCounts, SellerAssistantStockFailure>>;

  /** At most 100 Offers a call; more is cut into calls of 100. */
  ownStock(
    context: CallContext,
    offerIds: readonly string[],
  ): Promise<
    Result<{ readonly offers: readonly SellerAssistantOfferStock[] }, SellerAssistantStockFailure>
  >;
}

/** Nest token of the {@link InventorySellerAssistantFacade}, provided and exported by `InventoryModule`. */
export const INVENTORY_SELLER_ASSISTANT_FACADE = Symbol('INVENTORY_SELLER_ASSISTANT_FACADE');
