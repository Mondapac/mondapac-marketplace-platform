import type { Id, MarketContext } from '@mondapac/shared-kernel';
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
}

export const CHANGES_REQUEST_REPOSITORY = Symbol('CHANGES_REQUEST_REPOSITORY');
