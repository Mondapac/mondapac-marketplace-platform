import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** The most orders, and the most seller orders, one {@link OrderingOrderLabelsFacade.orderLabels} call names. */
export const MAX_ORDER_LABELS = 500;

export interface OrderLabelsAnswer {
  /** `MP-7K3D-9QXA` by order id; an unknown order, or another Market's, is absent. */
  readonly orders: ReadonlyMap<Id<'Order'>, string>;
  /** `MP-7K3D-9QXA-2` and its order by seller order id; absent alike. */
  readonly sellerOrders: ReadonlyMap<
    Id<'SellerOrder'>,
    { readonly orderId: Id<'Order'>; readonly reference: string }
  >;
}

export type OrderLabelsFailure = AccessDenied | { readonly code: 'validation.failed' };

/**
 * How people name an order, for the admin pages of a module that stores order ids only (payouts and
 * disputes). Its own facade: commission-payouts cannot import ordering (ordering imports it), so a
 * binding module hands it over at start. The first two methods run as the admin who reads: key
 * `ordering.order.view`, platform admins only. The `own` ones run as the signed-in seller: key
 * `ordering.seller-order.view`, that seller's parts only. The caller's Market only. Not exposed
 * over HTTP.
 */
export interface OrderingOrderLabelsFacade {
  orderLabels(
    context: CallContext,
    request: {
      readonly orderIds: readonly Id<'Order'>[];
      readonly sellerOrderIds: readonly Id<'SellerOrder'>[];
    },
  ): Promise<Result<OrderLabelsAnswer, OrderLabelsFailure>>;

  /**
   * The order an admin typed the reference of. With a seller part (`-2`) the order must have that
   * part. Null when no order of the Market has it; text that cannot be a reference is
   * `validation.failed`. The text is never logged.
   */
  orderOfReference(
    context: CallContext,
    request: { readonly reference: string },
  ): Promise<Result<Id<'Order'> | null, OrderLabelsFailure>>;

  /** {@link orderLabels} of the seller's own seller orders; another seller's is absent. */
  ownOrderLabels(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ): Promise<Result<OrderLabelsAnswer, OrderLabelsFailure>>;

  /** {@link orderOfReference} among the orders the seller has a part in; null for any other. */
  ownOrderOfReference(
    context: CallContext,
    request: { readonly reference: string },
  ): Promise<Result<Id<'Order'> | null, OrderLabelsFailure>>;
}

export const ORDERING_ORDER_LABELS_FACADE = Symbol('ORDERING_ORDER_LABELS_FACADE');
