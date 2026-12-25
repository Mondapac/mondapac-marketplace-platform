import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { StoreHours } from '../../domain/store-hours';

/** One seller's answer: its hours, or that it has no approved file and takes no new order. */
export type StoreHoursAnswer = StoreHours | 'no-approved-seller';

/**
 * When each store of a cart is open (ADR-0064 decision 8), from `sellers`, read fresh every time.
 * One read for all the sellers. Null when the read fails or one seller's schedule cannot be read:
 * the caller answers that it could not check, and never guesses that a store is open.
 */
export interface StoreSchedules {
  hoursOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, StoreHoursAnswer> | null>;

  /** Which of these stores {@link hoursOf} cannot answer for now: all of them when the read fails. */
  unreadableOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlySet<Id<'Seller'>>>;
}

export const STORE_SCHEDULES = Symbol('ORDERING_STORE_SCHEDULES');
