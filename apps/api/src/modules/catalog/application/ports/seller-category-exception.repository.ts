import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SellerCategoryExceptionRecord } from '../business-activities/seller-category-exceptions';

/**
 * The per-seller category exceptions (`catalog.category_exceptions`, business activities v2
 * phase 4). Every read and write is for the unit's Market only; a row of another Market is never
 * seen. Runs inside the caller's unit.
 */
export interface SellerCategoryExceptionRepository {
  /** Every exception of the seller, ended ones too, oldest first. */
  listForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<readonly SellerCategoryExceptionRecord[]>;

  /** The categories of the seller's exceptions that have not ended at `now`. */
  liveCategoryIds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
  ): Promise<readonly Id<'Category'>[]>;

  /**
   * Inserts the rows and answers how many were written: a row whose seller and category is already
   * held (another admin added it meanwhile) is skipped by the unique key, so the caller sees fewer.
   */
  add(market: MarketContext, records: readonly SellerCategoryExceptionRecord[]): Promise<number>;

  /** Deletes ended rows of these categories (an add replaces an ended exception). */
  removeEnded(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    categoryIds: readonly Id<'Category'>[],
    now: Temporal.Instant,
  ): Promise<number>;

  /** Deletes one exception of the seller; null when it is not there (or another seller's). */
  remove(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    exceptionId: Id<'SellerCategoryException'>,
  ): Promise<SellerCategoryExceptionRecord | null>;
}

export const SELLER_CATEGORY_EXCEPTION_REPOSITORY = Symbol('SELLER_CATEGORY_EXCEPTION_REPOSITORY');
