import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../../platform/authz';

// What the work on a dispute needs from the modules that own the facts of the order: ordering,
// shipping, notifications and customers. They reach this module, so its files cannot import them;
// `DisputeEvidenceModule` binds their facades, whose answers have these shapes. Every method runs as
// the admin who asks, in the caller's Market, on ONE order.

/** One seller's part of a disputed order: whether the goods went out and arrived. */
export interface DisputedOrderPart {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly reference: string;
  readonly sellerId: Id<'Seller'>;
  readonly storeName: string | null;
  readonly deliveryMethod: string;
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
  /** Who bought: whose key seals what admins write about the dispute. */
  readonly accountId: Id<'Account'>;
  readonly paidAt: Temporal.Instant | null;
  readonly parts: readonly DisputedOrderPart[];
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
  readonly parts: readonly (DisputedOrderPart & {
    readonly lines: readonly {
      readonly productName: string | null;
      readonly variantLabel: string | null;
      readonly quantity: number;
      readonly unitPrice: Money;
      readonly discount: Money;
      readonly amount: Money;
    }[];
    readonly shipping: Money;
    readonly shippingDiscount: Money;
    readonly tax: Money | null;
    readonly total: Money;
  })[];
  readonly refunds: readonly {
    readonly amount: Money;
    readonly settledAt: Temporal.Instant | null;
  }[];
}

/** Who bought the order. PERSONAL DATA: never logged, stored or put in an event. */
export interface DisputedOrderBuyer {
  readonly accountId: Id<'Account'>;
  readonly displayName: string | null;
  readonly email: string | null;
  readonly address: {
    readonly recipient: string;
    readonly line1: string;
    readonly line2: string | null;
    readonly suburb: string;
    readonly region: string | null;
    readonly postcode: string;
    readonly countryCode: string;
  } | null;
}

/** Which emails about an order the mail provider took for its buyer, the oldest first. */
export interface BuyerOrderMails {
  readonly mails: readonly {
    readonly kind: string;
    readonly sellerOrderId: Id<'SellerOrder'> | null;
    readonly sentAt: Temporal.Instant;
  }[];
  /** Mails before this instant were not recorded; null while the Market has no record at all. */
  readonly recordedSince: Temporal.Instant | null;
}

/** A courier's own record of a delivery: only what the evidence pack may show. */
export interface CourierRecord {
  readonly fleet: string;
  readonly carrierReference: string;
  readonly proofOfDelivery: boolean;
  readonly bookedAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

type Refusal = { readonly code: string };

export interface DisputeCaseSources {
  readonly ordering: {
    orderFacts(
      context: CallContext,
      orderId: Id<'Order'>,
    ): Promise<Result<DisputedOrderFacts, Refusal>>;
    receipt(
      context: CallContext,
      orderId: Id<'Order'>,
    ): Promise<Result<DisputedOrderReceipt, Refusal>>;
    buyer(context: CallContext, orderId: Id<'Order'>): Promise<Result<DisputedOrderBuyer, Refusal>>;
  };
  readonly orderMails: {
    buyerMailsOf(
      context: CallContext,
      orderId: Id<'Order'>,
    ): Promise<Result<BuyerOrderMails, Refusal>>;
  };
  readonly shipping: {
    /** Null: no courier delivery was booked for the seller order. */
    adminCarrierDetail(
      context: CallContext,
      sellerOrderId: Id<'SellerOrder'>,
    ): Promise<Result<CourierRecord | null, Refusal>>;
  };
  /** The one hourly limit, bulk alert and customer timeline of every page that shows a customer. */
  readonly reveals: {
    countReveal(
      context: CallContext,
    ): Promise<
      Result<
        true,
        | AccessDenied
        | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
        | { readonly code: 'access.unavailable' }
      >
    >;
    noteAddressShown(
      context: CallContext,
      accountId: Id<'Account'>,
    ): Promise<Result<true, Refusal>>;
  };
}

export const DISPUTE_CASE_SOURCES = Symbol('COMMISSION_PAYOUTS_DISPUTE_CASE_SOURCES');
