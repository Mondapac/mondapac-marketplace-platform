import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ChangesRequest } from '../../domain/changes-request';

/**
 * The store of changes requests (ADR-0071 decision 1). Every method runs in the open unit of the use
 * case and names the Market and the seller, so a request never reaches another seller.
 */
export interface ChangesRequestRepository {
  /** The request on this revision of this seller with its marks (sealed texts), or null. */
  find(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    revisionId: Id<'BusinessFileRevision'>,
  ): Promise<ChangesRequest | null>;

  /** Inserts a request with its marks. One per revision: a second is a database error. */
  add(market: MarketContext, sellerId: Id<'Seller'>, request: ChangesRequest): Promise<void>;

  /**
   * How many extra submissions the seller has in the 24-hour window that started at
   * `windowStartedAt` (ADR-0071 decision 1.6). Each request of the seller that raised no window's
   * limit yet raises this one, for good. Runs in the unit that reserves the submission, which holds
   * the counter's row, so two submissions never count a request twice.
   */
  extraSubmissionsIn(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    windowStartedAt: Temporal.Instant,
  ): Promise<number>;
}

export const CHANGES_REQUEST_REPOSITORY = Symbol('CHANGES_REQUEST_REPOSITORY');
