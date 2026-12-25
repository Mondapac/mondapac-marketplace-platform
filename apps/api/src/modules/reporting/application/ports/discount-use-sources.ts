import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { DiscountedOrder } from '../../domain/discount-use';
import type { SourcePage, SourceUnavailable, SourceWindow } from './report-sources';

/** The most orders one call reads (the smallest limit of the owners' facades). */
export const DISCOUNT_USE_BATCH = 100;

/**
 * What can change an order's discounts: `orders` (paid, or cancelled after it) and `refunds` (a
 * refund succeeded).
 */
export const DISCOUNT_CHANGE_LISTS = ['orders', 'refunds'] as const;
export type DiscountChangeList = (typeof DISCOUNT_CHANGE_LISTS)[number];

/**
 * What the discount uses are read from (marketing plan PR 0.8): promotions and ordering through
 * their reporting facades, with the caller's system-actor context unchanged. No customer, no code.
 */
export interface DiscountUseSources {
  /** The orders that changed in the window; a page may name one twice (`refunds`). */
  changed(
    context: CallContext,
    list: DiscountChangeList,
    window: SourceWindow,
    after: string | null,
  ): Promise<Result<SourcePage<string>, SourceUnavailable>>;
  /** The discounts of at most {@link DISCOUNT_USE_BATCH} orders; one without any is absent. */
  orders(
    context: CallContext,
    orderIds: readonly string[],
  ): Promise<Result<readonly DiscountedOrder[], SourceUnavailable>>;
}

export const DISCOUNT_USE_SOURCES = Symbol('reporting.DiscountUseSources');
