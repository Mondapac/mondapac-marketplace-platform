import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { BuyerOrderMailKind } from '../../contracts/order-mails.facade';

export interface BuyerOrderMailRecord {
  /** The event that made the mail. */
  readonly eventId: string;
  readonly orderId: string;
  /** Null when the mail is about the whole order. */
  readonly sellerOrderId: string | null;
  readonly kind: BuyerOrderMailKind;
  readonly sentAt: Temporal.Instant;
}

/** Which emails about an order were handed to the mail provider for its buyer. Runs in the open unit. */
export interface BuyerOrderMailRepository {
  insert(market: MarketContext, mail: BuyerOrderMailRecord): Promise<void>;

  /** The mails of one order, the oldest first, at most `limit`. */
  ofOrder(
    market: MarketContext,
    orderId: Id<'Order'>,
    limit: number,
  ): Promise<readonly BuyerOrderMailRecord[]>;

  /** When the Market's first mail was recorded; null while there is none. */
  recordedSince(market: MarketContext): Promise<Temporal.Instant | null>;
}

export const BUYER_ORDER_MAIL_REPOSITORY = Symbol('NOTIFICATIONS_BUYER_ORDER_MAIL_REPOSITORY');
