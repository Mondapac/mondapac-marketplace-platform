import type { Temporal } from '@mondapac/shared-kernel';
import type {
  RefundReportFacts,
  ReportAmount,
  SellerOrderReportFacts,
} from '../contracts/ordering-reporting.facade';
import { platformShareOf } from '../domain/discounts';
import { readyByOf, type OrderState, type SellerOrder } from '../domain/order';
import type { Refund } from '../domain/refund';

/**
 * A price with or without its tax as an amount that includes it (dashboards upgrade phase 3).
 * An unknown tax (a line placed before tax was recorded) counts as 0: never guessed.
 */
export function reportAmount(
  net: bigint,
  tax: bigint | null,
  inclusive: boolean | null,
): ReportAmount {
  const known = tax ?? 0n;
  return inclusive === false ? { amount: net + known, tax: known } : { amount: net, tax: known };
}

const compareInstants = (a: Temporal.Instant, b: Temporal.Instant): number =>
  a.epochNanoseconds < b.epochNanoseconds ? -1 : a.epochNanoseconds > b.epochNanoseconds ? 1 : 0;

/**
 * Whether the seller handed the order over (ready, else shipped) by its ready-by promise, counted
 * from its acceptance ({@link readyByOf}). Null when it has no promise (not accepted yet, or no
 * minutes), or has not been handed over and the promise has not passed yet; false once the
 * promise passed without it.
 */
export function shippedOnTimeOf(
  sellerOrder: Pick<
    SellerOrder,
    | 'acceptedAt'
    | 'deliveryMethod'
    | 'deliveryWindow'
    | 'readyPrepMinutes'
    | 'readyAt'
    | 'shippedAt'
  >,
  now: Temporal.Instant,
): boolean | null {
  const by = readyByOf(sellerOrder);
  if (by === null) return null;
  const handedOver = sellerOrder.readyAt ?? sellerOrder.shippedAt;
  if (handedOver === null) {
    return compareInstants(now, by) > 0 ? false : null;
  }
  return compareInstants(handedOver, by) <= 0;
}

/**
 * Whether the discounts the platform paid are part of the seller's taxed sale, by the rule frozen on
 * the order. An order with such a discount and without a rule was placed by a release before the rule,
 * which taxed the price after the whole discount.
 */
const countsAsSale = (order: OrderState): boolean =>
  order.platformDiscountTax === 'does-not-reduce';

/** The facts of one seller order of `order`, for reporting. Ids and money only. */
export function sellerOrderReportFacts(
  order: OrderState,
  sellerOrder: SellerOrder,
  now: Temporal.Instant,
): SellerOrderReportFacts {
  return {
    orderId: order.id,
    sellerOrderId: sellerOrder.id,
    sellerId: sellerOrder.sellerId,
    currency: order.total.currency,
    lines: order.lines
      .filter((line) => line.sellerOrderId === sellerOrder.id)
      .map((line) => ({
        offerId: line.offerId,
        quantity: line.quantity,
        goods: reportAmount(
          line.lineAmount - line.discountAmount,
          line.taxAmount,
          line.taxInclusive,
        ),
        taxRateBps: line.taxAmount === null ? null : line.taxRateBps,
        platformDiscount: countsAsSale(order) ? line.discountPlatformShare : 0n,
      })),
    shipping: reportAmount(
      sellerOrder.shipping - sellerOrder.shippingDiscount,
      sellerOrder.shippingTax,
      sellerOrder.shippingTaxInclusive,
    ),
    // A delivery that cost nothing holds no tax, whoever placed it: that is known.
    shippingTaxRecorded:
      sellerOrder.shippingTax !== null || sellerOrder.shipping === sellerOrder.shippingDiscount,
    platformRegistered: order.platformRegistered,
    paidAt: order.status === 'confirmed' ? order.confirmedAt : null,
    cancelledAt: order.status === 'cancelled' ? order.cancelledAt : null,
    shippedAt: sellerOrder.shippedAt,
    shippedOnTime: order.status === 'confirmed' ? shippedOnTimeOf(sellerOrder, now) : null,
    deliveredAt: sellerOrder.deliveredAt,
    deliveryMethod: sellerOrder.deliveryMethod,
    deliveryQuoteId: sellerOrder.deliveryQuote?.quoteId ?? null,
    // Frozen at payment; never an account id.
    buyerFirstOrder: sellerOrder.buyerFirst?.order ?? null,
    buyerFirstWithSeller: sellerOrder.buyerFirst?.withSeller ?? null,
    sellerRegistered: sellerOrder.sellerRegistered,
  };
}

/**
 * The facts of one SUCCEEDED refund, for reporting; null for one pending or failed. The Offer of
 * each refunded line comes from its order's lines; a line not found there is left out of the goods
 * lines (its money stays in the totals).
 */
export function refundReportFacts(refund: Refund, order: OrderState): RefundReportFacts | null {
  if (refund.state !== 'succeeded' || refund.settledAt === null) return null;
  const orderLines = new Map(order.lines.map((line) => [line.id, line] as const));
  const lines = [];
  for (const line of refund.lines) {
    const orderLine = orderLines.get(line.orderLineId);
    if (orderLine === undefined) continue;
    lines.push({
      offerId: orderLine.offerId,
      quantity: line.quantity,
      goods: { amount: line.gross, tax: line.tax },
      taxRateBps: line.taxRateBps,
      platformDiscount: countsAsSale(order)
        ? platformShareOf(orderLine, line.unitsBefore, line.quantity)
        : 0n,
    });
  }
  return {
    refundId: refund.id,
    orderId: refund.orderId,
    sellerOrderId: refund.sellerOrderId,
    sellerId: refund.sellerId,
    currency: refund.currency,
    total: { amount: refund.gross, tax: refund.tax },
    shipping:
      refund.shipping === null
        ? { amount: 0n, tax: 0n }
        : { amount: refund.shipping.gross, tax: refund.shipping.tax },
    refundedAt: refund.settledAt,
    lines,
    sellerRegistered:
      order.sellerOrders.find((part) => part.id === refund.sellerOrderId)?.sellerRegistered ?? null,
  };
}
