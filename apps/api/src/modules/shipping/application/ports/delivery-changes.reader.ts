import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { DeliveryChangesWindow } from '../../contracts/shipping-reporting.facade';

/**
 * The read behind reporting's delivery cost reconcile (delivery cost report, PR 1.3): which seller
 * orders had a change on shipping's side. Runs in a read-only unit, scoped to the Market. Ids only.
 */
export interface DeliveryChangesReader {
  /**
   * The seller orders with a booking, a fallback or a fleet fee written in the window, or billed on an
   * invoice confirmed, voided after that or settled in it, each once, by id after `after`, at most `limit`.
   */
  changedIn(
    market: MarketContext,
    window: DeliveryChangesWindow,
    after: Id<'SellerOrder'> | null,
    limit: number,
  ): Promise<readonly Id<'SellerOrder'>[]>;
}

export const DELIVERY_CHANGES_READER = Symbol('DELIVERY_CHANGES_READER');
