import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { SellersUnavailable, SellersValidationFailed } from './sellers.facade';

/** The most sellers one page may hold. */
export const MAX_APPROVED_SELLERS_PAGE = 500;

/** One page in id order: `after` is the last id of the page before it. */
export interface ApprovedSellersPage {
  readonly after: Id<'Seller'> | null;
  readonly limit: number;
}

/**
 * Every approved seller of the Market, page by page, for a message to all of them (commission settings
 * PR 2). Approved means that an admin approved the details, also when the seller may not sell now. Rule
 * `system`. Ids only. A failed read is `sellers.unavailable`, never a shorter page.
 */
export interface ApprovedSellersReader {
  approvedSellers(
    context: CallContext,
    page: ApprovedSellersPage,
  ): Promise<
    Result<readonly Id<'Seller'>[], AccessDenied | SellersValidationFailed | SellersUnavailable>
  >;
}

/** Nest token of the {@link ApprovedSellersReader}, provided and exported by `SellersModule`. */
export const APPROVED_SELLERS = Symbol('APPROVED_SELLERS');
