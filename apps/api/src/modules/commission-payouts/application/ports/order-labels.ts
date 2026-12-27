import type { CallContext, Id } from '@mondapac/shared-kernel';

export interface SellerOrderLabel {
  readonly orderId: Id<'Order'>;
  /** `MP-7K3D-9QXA-2`. */
  readonly reference: string;
}

export interface OrderLabelsAnswer {
  readonly orders: ReadonlyMap<string, string>;
  readonly sellerOrders: ReadonlyMap<string, SellerOrderLabel>;
}

export type OrderOfReference =
  | { readonly kind: 'found'; readonly orderId: Id<'Order'> }
  /** No order of the Market has it. */
  | { readonly kind: 'unknown' }
  /** Text that cannot be an order reference. */
  | { readonly kind: 'not-reference' }
  /** The caller may not see orders. */
  | { readonly kind: 'not-allowed' };

/**
 * How people name the orders that this module stores by id (ordering's references). Read outside a
 * unit of work, under the reader's own context: without the key to see orders (an admin's
 * `ordering.order.view`, a seller's `ordering.seller-order.view`) there are no labels. A seller
 * only ever gets its own seller orders; `orderIds` are an admin's to ask for.
 */
export interface OrderLabels {
  /**
   * An order that cannot be named is absent. Any number of ids. Never throws: a read that fails
   * answers no labels, and the page shows the ids.
   */
  labelsOf(
    context: CallContext,
    ids: {
      readonly orderIds?: readonly Id<'Order'>[];
      readonly sellerOrderIds?: readonly Id<'SellerOrder'>[];
    },
  ): Promise<OrderLabelsAnswer>;

  /** Throws when ordering cannot answer: a search is then refused, never answered with nothing. */
  orderOf(context: CallContext, reference: string): Promise<OrderOfReference>;
}

export const ORDER_LABELS = Symbol('COMMISSION_PAYOUTS_ORDER_LABELS');
