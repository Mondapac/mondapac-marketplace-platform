import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { ApprovedSellersPage } from '../../contracts/approved-sellers.contract';

/** Reads the ids of the approved sellers of one Market, in id order, in the open unit. */
export interface ApprovedSellersPageReader {
  page(market: MarketContext, page: ApprovedSellersPage): Promise<readonly Id<'Seller'>[]>;
}

export const APPROVED_SELLERS_PAGE_READER = Symbol('APPROVED_SELLERS_PAGE_READER');
