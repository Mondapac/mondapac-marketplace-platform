import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** The largest page of {@link OrderingPurchasesFacade.purchaseIds} and `refundedSellerOrderIds`. */
export const MAX_PURCHASE_IDS = 500;

/** One seller's part of a paid order, in minor units as the buyer paid it. */
export interface PurchasePart {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  /**
   * The goods after every discount, tax included, without delivery. Null when a line's tax was
   * never recorded: nothing is guessed.
   */
  readonly goods: bigint | null;
  /** Goods and delivery. */
  readonly total: bigint;
  /** How much of `total` was paid with store credit. */
  readonly credit: bigint;
  /** What refunds that succeeded gave back of the goods, tax included. */
  readonly refundedGoods: bigint;
  /** A refund is on its way and may still succeed. */
  readonly refundPending: boolean;
  /** The same goods line by line. */
  readonly lines: readonly PurchaseLine[];
}

/** One line of a part, as the buyer paid it (marketing PR 6.8). */
export interface PurchaseLine {
  readonly offerId: Id<'Offer'>;
  /** As `goods` of the part. */
  readonly goods: bigint | null;
  /** What refunds that succeeded gave back of the line, tax included. */
  readonly refundedGoods: bigint;
}

/** A paid order as the points of a purchase need it (marketing PR 6.1): ids and amounts only. */
export interface Purchase {
  readonly orderId: Id<'Order'>;
  readonly accountId: Id<'Account'>;
  readonly currency: string;
  readonly placedAt: Temporal.Instant;
  readonly parts: readonly PurchasePart[];
}

export type PurchaseFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  | { readonly code: 'ordering.order-not-found' }
  /** The order is not paid (yet). */
  | { readonly code: 'ordering.facts-unavailable' };

export interface PurchaseIdsRequest {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  /** The `next` of the page before; null for the first. */
  readonly after: string | null;
  /** 1 to {@link MAX_PURCHASE_IDS}. */
  readonly limit: number;
}

export interface PurchaseIds<K extends string> {
  readonly ids: readonly Id<K>[];
  readonly next: string | null;
}

export type PurchaseIdsFailure = AccessDenied | { readonly code: 'validation.failed' };

export interface BuyerOrdersRequest {
  readonly accountId: Id<'Account'>;
  /** Orders placed before it are left out. */
  readonly since: Temporal.Instant;
}

export interface MoneyOnItsWayBack {
  /** A refund of one of the orders was asked for and has neither succeeded nor failed. */
  readonly refundPending: boolean;
  /** The paid orders, the newest first, at most {@link MAX_PURCHASE_IDS}. */
  readonly orderIds: readonly Id<'Order'>[];
}

/** The Offers of one seller's part of a paid order. */
export interface PurchasedOffers {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly offerIds: readonly Id<'Offer'>[];
}

/** A paid order beside what its buyer bought before it (marketing PR 6.5): ids only. */
export interface PurchaseHistory {
  readonly parts: readonly PurchasedOffers[];
  /**
   * The parts of the buyer's orders paid before this one, the newest orders first, at most
   * {@link MAX_PURCHASE_IDS} orders. A part whose goods were refunded in full is left out: the buyer
   * kept nothing of it.
   */
  readonly before: readonly PurchasedOffers[];
}

/** What the points program reads of paid orders. Every method is rule `system`; not over HTTP. */
export interface OrderingPurchasesFacade {
  purchase(
    context: CallContext,
    request: { readonly orderId: string },
  ): Promise<Result<Purchase, PurchaseFailure>>;
  /** What a paid order holds, and what its buyer had bought before it. */
  purchaseHistory(
    context: CallContext,
    request: { readonly orderId: string },
  ): Promise<Result<PurchaseHistory, PurchaseFailure>>;
  /** The paid orders placed in `[from, to)`, by id. */
  purchaseIds(
    context: CallContext,
    request: PurchaseIdsRequest,
  ): Promise<Result<PurchaseIds<'Order'>, PurchaseIdsFailure>>;
  /**
   * The seller orders of the refunds that succeeded in `[from, to)`, by refund; one with several
   * refunds may come several times. A refund that took over 90 days to succeed is left out.
   */
  refundedSellerOrderIds(
    context: CallContext,
    request: PurchaseIdsRequest,
  ): Promise<Result<PurchaseIds<'SellerOrder'>, PurchaseIdsFailure>>;
  /** Whether money of a buyer's recent paid orders is on its way back, with their ids. */
  moneyOnItsWayBack(
    context: CallContext,
    request: BuyerOrdersRequest,
  ): Promise<Result<MoneyOnItsWayBack, PurchaseIdsFailure>>;
}

export const ORDERING_PURCHASES_FACADE = Symbol('ORDERING_PURCHASES_FACADE');
