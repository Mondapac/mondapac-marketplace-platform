import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  CampaignDiscountUse,
  CampaignNetGroup,
  CampaignSellerOrder,
} from '../../domain/campaign-report';
import type { DayRange } from '../../domain/period';

/**
 * Reporting's own rows of one campaign's orders, in the Market and one currency, in a read-only
 * unit. Any number of order ids may be asked.
 */
export interface CampaignReportReader {
  /** The uses of the discounts by orders paid in the range, at most `limit`, in no order. */
  usesOf(
    market: MarketContext,
    currency: string,
    discountKeys: readonly string[],
    range: DayRange,
    limit: number,
  ): Promise<readonly CampaignDiscountUse[]>;
  /** The seller orders of the orders that were paid in the range, each with its refunds. */
  sellerOrdersOf(
    market: MarketContext,
    currency: string,
    orderIds: readonly string[],
    range: DayRange,
  ): Promise<readonly CampaignSellerOrder[]>;
  /** The net revenue rows of the orders by status; an order without a row is in none. */
  netOf(
    market: MarketContext,
    currency: string,
    orderIds: readonly string[],
  ): Promise<readonly CampaignNetGroup[]>;
}

export const CAMPAIGN_REPORT_READER = Symbol('reporting.CampaignReportReader');
