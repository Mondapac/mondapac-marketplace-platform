import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { DeliveryMethod } from '../domain/delivery-method';

/** One seller's part of a disputed order: only what says whether the goods went out and arrived. */
export interface DisputedOrderPart {
  readonly sellerOrderId: Id<'SellerOrder'>;
  /** `MP-7K3D-9QXA-2`. */
  readonly reference: string;
  readonly sellerId: Id<'Seller'>;
  readonly storeName: string | null;
  readonly deliveryMethod: DeliveryMethod;
  readonly carrier: string | null;
  readonly trackingRef: string | null;
  readonly shippedAt: Temporal.Instant | null;
  /** Delivered, or collected for a pickup. */
  readonly deliveredAt: Temporal.Instant | null;
  readonly cancelledAt: Temporal.Instant | null;
}

export interface DisputedOrderFacts {
  readonly orderId: Id<'Order'>;
  readonly reference: string;
  /** The customer the order belongs to: whose key seals what admins write about the dispute. */
  readonly accountId: Id<'Account'>;
  /** When the payment was confirmed; null for an order nobody paid. */
  readonly paidAt: Temporal.Instant | null;
  readonly parts: readonly DisputedOrderPart[];
}

export interface DisputedOrderLine {
  readonly productName: string | null;
  readonly variantLabel: string | null;
  readonly quantity: number;
  readonly unitPrice: Money;
  readonly discount: Money;
  readonly amount: Money;
  /** Null on lines placed before tax was recorded. */
  readonly tax: Money | null;
}

/** One seller's part of the receipt. */
export interface DisputedOrderReceiptPart extends DisputedOrderPart {
  readonly lines: readonly DisputedOrderLine[];
  readonly shipping: Money;
  readonly shippingDiscount: Money;
  readonly tax: Money | null;
  readonly total: Money;
}

/** A refund the customer has received. No reason code, loss bearer or person. */
export interface DisputedOrderRefund {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly amount: Money;
  readonly storeCredit: Money;
  readonly settledAt: Temporal.Instant | null;
}

export interface DisputedOrderReceipt {
  readonly orderId: Id<'Order'>;
  readonly reference: string;
  readonly placedAt: Temporal.Instant;
  readonly paidAt: Temporal.Instant | null;
  readonly total: Money;
  readonly tax: Money | null;
  readonly storeCredit: Money;
  readonly cardAmount: Money;
  readonly parts: readonly DisputedOrderReceiptPart[];
  readonly refunds: readonly DisputedOrderRefund[];
}

/** The delivery address of a disputed order, field by field: never the phone or a delivery note. */
export interface DisputedOrderAddress {
  readonly recipient: string;
  readonly line1: string;
  readonly line2: string | null;
  readonly suburb: string;
  readonly region: string | null;
  readonly postcode: string;
  readonly countryCode: string;
}

/** Who bought the order. PERSONAL DATA: never logged, stored or put in an event. */
export interface DisputedOrderBuyer {
  readonly accountId: Id<'Account'>;
  readonly displayName: string | null;
  readonly email: string | null;
  /** Null for a pickup, an order from before addresses were kept, and an erased account. */
  readonly address: DisputedOrderAddress | null;
}

export type DisputedOrderFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  | { readonly code: 'ordering.order-not-found' };

/**
 * What ordering tells about ONE disputed order, for the dispute page and its evidence pack
 * (accounting PR 3.1). Each method runs as the admin who asks (a platform admin acting as
 * themselves) in the caller's Market, and takes one order id, so no call can walk other orders.
 * Not exposed over HTTP; commission-payouts composes it.
 */
export interface OrderingDisputeEvidenceFacade {
  /** Key `ordering.order.view`. */
  orderFacts(
    context: CallContext,
    orderId: Id<'Order'>,
  ): Promise<Result<DisputedOrderFacts, DisputedOrderFailure>>;

  /** Keys `ordering.order.view` and `commission-payouts.dispute.evidence`. */
  receipt(
    context: CallContext,
    orderId: Id<'Order'>,
  ): Promise<Result<DisputedOrderReceipt, DisputedOrderFailure>>;

  /**
   * Keys `ordering.order.view`, `commission-payouts.dispute.evidence` and
   * `identity.customer-account.view`. The caller counts, audits and notes the reading first.
   */
  buyer(
    context: CallContext,
    orderId: Id<'Order'>,
  ): Promise<Result<DisputedOrderBuyer, DisputedOrderFailure>>;
}

export const ORDERING_DISPUTE_EVIDENCE_FACADE = Symbol('ORDERING_DISPUTE_EVIDENCE_FACADE');
