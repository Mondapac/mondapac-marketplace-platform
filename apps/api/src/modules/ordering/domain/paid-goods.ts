import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { OrderLine } from './order';
import type { LossReasonCode } from './reason-codes';
import type { Refund, RefundReason } from './refund';

// What the buyer paid for the goods of a seller order: its lines after every discount (the
// seller's and the platform's), tax included, without the delivery fee. The buyer club counts it.
// Never the seller's money: that is `goods` of the delivered facts and the seller ledger.

/** One refund that succeeded, as it touches the goods: ids and personal data are left out. */
export interface PaidGoodsRefund {
  /** What the buyer got back for goods, tax included, without any delivery fee; above zero. */
  readonly amount: bigint;
  readonly reason: RefundReason;
  /** Why the platform bears the loss; null when the seller does. */
  readonly lossReasonCode: LossReasonCode | null;
  readonly requestedAt: Temporal.Instant;
}

/** The goods the buyer paid for in one delivered seller order, and what came back. */
export interface DeliveredPaidGoods {
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly customerAccountId: Id<'Account'>;
  readonly deliveredAt: Temporal.Instant;
  readonly currency: string;
  /** Null when a line's price excludes tax and its tax was never recorded: nothing is guessed. */
  readonly paidGoods: bigint | null;
  readonly refunds: readonly PaidGoodsRefund[];
}

/** The place of a seller order in the walk by delivery time. */
export interface DeliveredPaidGoodsCursor {
  readonly deliveredAt: Temporal.Instant;
  readonly sellerOrderId: Id<'SellerOrder'>;
}

/** The lines after their discounts, with the tax added where the price excludes it. */
export function paidGoodsOf(
  lines: readonly Pick<OrderLine, 'lineAmount' | 'discountAmount' | 'taxInclusive' | 'taxAmount'>[],
): bigint | null {
  let paid = 0n;
  for (const line of lines) {
    if (!line.taxInclusive && line.taxAmount === null) return null;
    paid += line.lineAmount - line.discountAmount + (line.taxInclusive ? 0n : line.taxAmount!);
  }
  return paid;
}

/** The refunds that succeeded and gave goods back (one of the delivery fee alone is left out). */
export function paidGoodsRefundsOf(
  refunds: readonly (Pick<
    Refund,
    'state' | 'gross' | 'reason' | 'lossReasonCode' | 'requestedAt'
  > & { readonly shipping: Pick<NonNullable<Refund['shipping']>, 'gross'> | null })[],
): PaidGoodsRefund[] {
  return refunds.flatMap((refund) => {
    const amount = refund.gross - (refund.shipping?.gross ?? 0n);
    return refund.state !== 'succeeded' || amount <= 0n
      ? []
      : [
          {
            amount,
            reason: refund.reason,
            lossReasonCode: refund.lossReasonCode,
            requestedAt: refund.requestedAt,
          },
        ];
  });
}
