import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { PaidPart } from '../../domain/order-points';

/** One seller's part of a paid order, as it is now. */
export interface PurchasePart extends Omit<PaidPart, 'goods'> {
  readonly sellerId: Id<'Seller'>;
  /** Null when it cannot be known. */
  readonly goods: bigint | null;
  readonly refundedGoods: bigint;
  readonly refundPending: boolean;
}

export interface Purchase {
  readonly orderId: Id<'Order'>;
  readonly accountId: Id<'Account'>;
  readonly currency: string;
  readonly placedAt: Temporal.Instant;
  readonly parts: readonly PurchasePart[];
}

/** How far the money of a seller order is. */
export interface Release {
  /** When its refund window ends; null while it is not delivered. */
  readonly eligibleAt: Temporal.Instant | null;
  readonly onHold: boolean;
  readonly disputeLost: boolean;
}

/** One page of ids; `next` goes back in as `after`. */
export interface IdPage<K extends string> {
  readonly ids: readonly Id<K>[];
  readonly next: string | null;
}

export interface Window {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

/**
 * What the points of a purchase need from ordering, commission-payouts, identity and memberships.
 * Every call throws when there is no answer: nothing is decided on a guess, and the caller is run
 * again later.
 */
export interface PurchasePeers {
  purchase(context: CallContext, orderId: Id<'Order'>): Promise<Purchase>;
  release(context: CallContext, sellerOrderId: Id<'SellerOrder'>): Promise<Release>;
  accountExists(context: CallContext, accountId: Id<'Account'>): Promise<boolean>;
  /** Of these shops, the buyer's own. */
  ownShops(
    context: CallContext,
    accountId: Id<'Account'>,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<readonly Id<'Seller'>[]>;
  /** The buyer's plan at a moment; null: on none. */
  planAt(
    context: CallContext,
    accountId: Id<'Account'>,
    at: Temporal.Instant,
  ): Promise<{ readonly id: Id<'MembershipPlan'>; readonly key: string } | null>;
  /** The paid orders placed in a window. */
  orders(context: CallContext, window: Window, after: string | null): Promise<IdPage<'Order'>>;
  /** The seller orders refunded in a window. */
  refunded(
    context: CallContext,
    window: Window,
    after: string | null,
  ): Promise<IdPage<'SellerOrder'>>;
  /** The seller orders whose payment was lost in a dispute since an instant. */
  lostSince(context: CallContext, since: Temporal.Instant): Promise<readonly Id<'SellerOrder'>[]>;
}
