// The Counter screen's own answers (apps/api ordering, seller-counter-orders.controller.ts; panel
// sound, phase 3): nothing about the customer and no amount, because the screen stands in front of
// the shop's customers.

export const COUNTER_HREF = '/counter';

export type CounterDeliveryMethod = 'pickup' | 'instant' | 'same_day' | 'scheduled';

export interface CounterLine {
  /** Null when the catalogue could not name the product. */
  readonly productName: string | null;
  readonly variantLabel: string | null;
  readonly quantity: number;
}

export interface CounterOrder {
  readonly sellerOrderId: string;
  readonly reference: string;
  readonly deliveryMethod: CounterDeliveryMethod;
  /** On the server's clock in an answer, on this device's once read; null without a deadline. */
  readonly acceptBy: string | null;
  readonly lines: readonly CounterLine[];
}

export interface CounterAnswer {
  readonly acceptance: 'manual' | 'automatic';
  /** All waiting orders; `orders` holds the first 50. */
  readonly waiting: number;
  readonly orders: readonly CounterOrder[];
  readonly now: string;
}
