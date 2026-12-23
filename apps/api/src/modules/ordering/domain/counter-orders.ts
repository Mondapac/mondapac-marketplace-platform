import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { DeliveryMethod } from './delivery-method';

// The seller panel's Counter screen (panel sound, phase 3): a tablet on the shop's counter, in
// front of its customers. What it may know of an order is only what the shop needs to decide
// whether to take it: no customer, address, note, price, earnings or pickup code. These types are
// the whole of it, so that nothing else can reach the answer.

/** One product of a waiting order, the units already refunded left out. */
export interface CounterLineRecord {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly quantity: number;
}

export interface CounterOrderRecord {
  readonly sellerOrderId: Id<'SellerOrder'>;
  /** `MP-7K3D-9QXA-2`, as every page shows it. */
  readonly reference: string;
  readonly method: DeliveryMethod;
  /** Null when the order has no answer deadline. */
  readonly acceptBy: Temporal.Instant | null;
  readonly lines: readonly CounterLineRecord[];
}

/** The most orders one answer lists; `waiting` still counts them all. */
export const COUNTER_ORDERS_LIMIT = 50;
