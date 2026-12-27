import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

export const BUYER_ORDER_MAIL_KINDS = [
  'confirmation',
  'accepted',
  'ready',
  'shipped',
  'refund',
  'cancelled',
] as const;
export type BuyerOrderMailKind = (typeof BUYER_ORDER_MAIL_KINDS)[number];

export interface BuyerOrderMails {
  /** Oldest first. No address and no text: which mail, for which part, and when. */
  readonly mails: readonly {
    readonly kind: BuyerOrderMailKind;
    readonly sellerOrderId: Id<'SellerOrder'> | null;
    /** When the mail provider took it. Not a proof that it arrived. */
    readonly sentAt: Temporal.Instant;
  }[];
  /** Mails before this instant were not recorded; null while the Market has no record at all. */
  readonly recordedSince: Temporal.Instant | null;
}

/**
 * The emails about ONE order that were handed to the mail provider for its buyer (accounting PR
 * 3.1), for the dispute page and its evidence pack. Key `ordering.order.view`, a platform admin
 * acting as themselves, the caller's Market only. Not exposed over HTTP.
 */
export interface OrderMailsFacade {
  buyerMailsOf(
    context: CallContext,
    orderId: Id<'Order'>,
  ): Promise<Result<BuyerOrderMails, AccessDenied | { readonly code: 'validation.failed' }>>;
}

export const NOTIFICATIONS_ORDER_MAILS_FACADE = Symbol('NOTIFICATIONS_ORDER_MAILS_FACADE');
