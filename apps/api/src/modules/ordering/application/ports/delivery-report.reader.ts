import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  DeliveryReportFacts,
  DeliveryRowLabel,
  SellerOrderReference,
} from '../../contracts/ordering-reporting.facade';
import type { ParsedOrderReference } from '../../domain/order-reference';

/**
 * The read behind reporting's delivery cost facts (delivery cost report, PR 1.2). Runs in a
 * read-only unit, scoped to the Market. It selects its own columns and never loads the order: the
 * sealed ship-to address stays unread, and only {@link rowsOf} reads the buyer's account id.
 */
export interface DeliveryReportReader {
  /** The paid courier seller orders among the ids, by seller order id; the others are absent. */
  factsOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly DeliveryReportFacts[]>;
  /** The references of the ids, whatever the order's state; an unknown id is absent. */
  referencesOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly SellerOrderReference[]>;
  /** What ordering itself knows of the rows: everything but the customer. */
  rowsOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly Omit<DeliveryRowLabel, 'customer'>[]>;
  /** The paid courier seller orders of a reference or of some accounts, the newest payment first. */
  matching(
    market: MarketContext,
    by: ParsedOrderReference | { readonly accountIds: readonly Id<'Account'>[] },
    limit: number,
  ): Promise<readonly Id<'SellerOrder'>[]>;
  /** The open ones whose booked courier passed the cost cap, the newest payment first. */
  overCostCap(market: MarketContext, limit: number): Promise<readonly Id<'SellerOrder'>[]>;
}

export const DELIVERY_REPORT_READER = Symbol('DELIVERY_REPORT_READER');
