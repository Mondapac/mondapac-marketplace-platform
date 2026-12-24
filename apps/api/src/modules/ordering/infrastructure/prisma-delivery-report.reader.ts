import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { DeliveryReportReader } from '../application/ports/delivery-report.reader';
import type { DeliveryReportFacts } from '../contracts/ordering-reporting.facade';
import type { DeliveryAttention } from '../domain/delivery-method';
import { fulfilmentStage } from '../domain/fulfilment-stage';
import type { Fulfilment } from '../domain/order';

const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const orNull = (date: Date | null) => (date === null ? null : toInstant(date));

/** Only what the report needs: no account, reference, address, carrier text or tracking. */
const SELECT = {
  id: true,
  orderId: true,
  sellerId: true,
  paidAt: true,
  deliveryMethod: true,
  fulfilment: true,
  acceptedAt: true,
  readyAt: true,
  cancelledAt: true,
  refundedInFull: true,
  courierBookedAt: true,
  deliveryAttention: true,
  deliveryQuoteId: true,
  deliveryQuoteFleet: true,
  deliveryQuoteAmount: true,
  deliveryMarginAmount: true,
  shippingAmount: true,
  shippingDiscountAmount: true,
  shippingTaxAmount: true,
  shippingTaxInclusive: true,
  order: { select: { currency: true } },
} as const;

/**
 * {@link DeliveryReportReader} on `ordering.seller_orders` (by primary key) and the succeeded
 * `ordering.refunds` of the same seller orders (by their `(market_id, seller_order_id)` index),
 * `market_id` in every statement: two reads for a whole batch.
 */
export class PrismaDeliveryReportReader implements DeliveryReportReader {
  constructor(private readonly prisma: PrismaService) {}

  async factsOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly DeliveryReportFacts[]> {
    if (sellerOrderIds.length === 0) return [];
    const tx = this.prisma.tx(market);
    const ids = [...sellerOrderIds];
    const [rows, refunds] = await Promise.all([
      tx.orderingSellerOrder.findMany({
        where: {
          marketId: market.marketId,
          id: { in: ids },
          paidAt: { not: null },
          deliveryQuoteId: { not: null },
        },
        select: SELECT,
        orderBy: { id: 'asc' },
      }),
      tx.orderingRefund.groupBy({
        by: ['sellerOrderId'],
        where: { marketId: market.marketId, sellerOrderId: { in: ids }, state: 'succeeded' },
        _sum: { shippingGrossAmount: true },
      }),
    ]);
    const refunded = new Map(
      refunds.map((row) => [row.sellerOrderId, row._sum.shippingGrossAmount ?? 0n] as const),
    );
    return rows.map((row) => {
      if (
        row.paidAt === null ||
        row.deliveryQuoteId === null ||
        row.deliveryQuoteFleet === null ||
        row.deliveryQuoteAmount === null ||
        row.deliveryMarginAmount === null
      ) {
        // The WHERE and the quote CHECK keep paid, quoted seller orders only.
        throw new Error('ordering: a delivery fact without its payment time or quote');
      }
      const fulfilment = row.fulfilment as Fulfilment;
      return {
        orderId: row.orderId as Id<'Order'>,
        sellerOrderId: row.id as Id<'SellerOrder'>,
        sellerId: row.sellerId as Id<'Seller'>,
        currency: row.order.currency,
        paidAt: toInstant(row.paidAt),
        // A pickup has no quote (CHECK), and the method is one of the closed list (CHECK).
        deliveryMethod: row.deliveryMethod as DeliveryReportFacts['deliveryMethod'],
        stage: fulfilmentStage({ ...row, fulfilment }),
        fulfilment,
        attention: row.deliveryAttention as DeliveryAttention | null,
        cancelledAt: orNull(row.cancelledAt),
        courierBookedAt: orNull(row.courierBookedAt),
        quoteId: row.deliveryQuoteId,
        quotedFleet: row.deliveryQuoteFleet,
        quote: row.deliveryQuoteAmount,
        margin: row.deliveryMarginAmount,
        // A tax on top of the price is part of what the buyer is charged for delivery.
        price:
          row.shippingTaxInclusive === false
            ? row.shippingAmount + (row.shippingTaxAmount ?? 0n)
            : row.shippingAmount,
        discount: row.shippingDiscountAmount,
        refunded: refunded.get(row.id) ?? 0n,
      };
    });
  }
}
