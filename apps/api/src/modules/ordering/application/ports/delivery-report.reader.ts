import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  DeliveryReportFacts,
  SellerOrderReference,
} from '../../contracts/ordering-reporting.facade';

/**
 * The read behind reporting's delivery cost facts (delivery cost report, PR 1.2). Runs in a
 * read-only unit, scoped to the Market. It selects its own columns and never loads the order: the
 * sealed ship-to address and the buyer's account stay unread.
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
}

export const DELIVERY_REPORT_READER = Symbol('DELIVERY_REPORT_READER');
