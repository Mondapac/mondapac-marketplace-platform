import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { SellerSetupProgress } from '../../contracts/seller-setup-progress.contract';

/** Reads when many sellers did each part of the setup, in the open unit. */
export interface SetupProgressReader {
  /** A seller without a file in the Market is absent. */
  of(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerSetupProgress>>;
}

export const SETUP_PROGRESS_READER = Symbol('SETUP_PROGRESS_READER');
