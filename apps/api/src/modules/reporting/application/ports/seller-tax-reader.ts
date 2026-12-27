import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { MarketDay } from '../../domain/facts';
import type { SellerTaxDay } from '../../domain/registration-warning';
import type { SellerTaxGroup } from '../../domain/seller-tax';

/**
 * Reads the sellers' tax facts. Whoever shows its figures as a report checks first that the backfill kinds `seller-orders`,
 * `refunds`, `tax-sales` and `tax-refunds` of the Market have all finished without a failed fact: until
 * then the figures are incomplete (docs/modules/reporting/notes.md).
 */
export interface SellerTaxReader {
  /**
   * The documents whose day in their seller's own zone is from `from` to `to`, both included, added
   * up per seller, status and kind. Runs inside the caller's unit. One seller's money: a caller
   * needs its own protected permission.
   */
  groups(
    market: MarketContext,
    currency: string,
    period: { readonly from: MarketDay; readonly to: MarketDay },
  ): Promise<readonly SellerTaxGroup[]>;

  /**
   * One seller's documents whose day in its own zone is from `from` to `to`, both included, added up
   * per day, status and kind. Runs inside the caller's unit. For that seller's own page only.
   */
  sellerDays(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    currency: string,
    period: { readonly from: MarketDay; readonly to: MarketDay },
  ): Promise<readonly SellerTaxDay[]>;
}

/** The passes that bring in what the reader reads, for the time before these facts were recorded. */
export const SELLER_TAX_BACKFILL_KINDS = [
  'seller-orders',
  'refunds',
  'tax-sales',
  'tax-refunds',
] as const;

export const SELLER_TAX_READER = Symbol('reporting.SellerTaxReader');
