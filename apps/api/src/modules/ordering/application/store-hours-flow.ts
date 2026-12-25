import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { AcceptanceRules } from '../domain/acceptance';
import type { DeliveryMethod, DeliveryWindow } from '../domain/delivery-method';
import { prepMinutesBy, storeHoursRefusalOf } from '../domain/store-hours';
import type { OrderingPolicy } from './ports/ordering-policy';
import type { StoreHoursAnswer, StoreSchedules } from './ports/store-schedules';

// The stores' own opening hours at checkout (ADR-0064, seller panel upgrade PR 1.2), read once for
// all the sellers of a cart. Only behind the Market's switch: with it off nothing here is called.

/** What checkout needs to judge a choice by its store's hours. */
export interface CartStoreHours {
  readonly rules: AcceptanceRules;
  readonly pickupDaysAhead: number;
  of(sellerId: Id<'Seller'>): StoreHoursAnswer;
}

/** The hours of every seller of the cart; null when one cannot be read (fail closed, no guess). */
export async function readCartStoreHours(
  deps: {
    readonly policy: Pick<OrderingPolicy, 'pickupDaysAhead'>;
    readonly storeSchedules: StoreSchedules;
  },
  context: CallContext,
  rules: AcceptanceRules,
  sellerIds: readonly Id<'Seller'>[],
): Promise<CartStoreHours | null> {
  const pickupDaysAhead = deps.policy.pickupDaysAhead(context.market);
  if (pickupDaysAhead === null) return null;
  const hours = await deps.storeSchedules.hoursOf(context, sellerIds);
  if (hours === null) return null;
  return { rules, pickupDaysAhead, of: (sellerId) => hours.get(sellerId) ?? 'no-approved-seller' };
}

/** Whether the store takes this choice, placed at `at`. One without an approved file takes none. */
export function storeTakes(
  cart: CartStoreHours,
  sellerId: Id<'Seller'>,
  choice: { readonly method: DeliveryMethod; readonly window: DeliveryWindow | null },
  at: Temporal.Instant,
): boolean {
  const hours = cart.of(sellerId);
  return (
    hours !== 'no-approved-seller' &&
    storeHoursRefusalOf(cart.rules, hours, choice, at, cart.pickupDaysAhead) === null
  );
}

/** The preparation minutes to freeze on the seller order: more while the store is busy. */
export function prepMinutesOf(
  cart: CartStoreHours,
  sellerId: Id<'Seller'>,
  method: DeliveryMethod,
  prepMinutes: number | null,
  at: Temporal.Instant,
): number | null {
  const hours = cart.of(sellerId);
  return hours === 'no-approved-seller'
    ? prepMinutes
    : prepMinutesBy(hours, method, prepMinutes, at);
}
