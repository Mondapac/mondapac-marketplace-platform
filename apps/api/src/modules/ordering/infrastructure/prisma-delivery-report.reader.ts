import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { DeliveryReportReader } from '../application/ports/delivery-report.reader';
import type {
  DeliveryReportFacts,
  DeliveryRowLabel,
  SellerOrderReference,
} from '../contracts/ordering-reporting.facade';
import type { DeliveryAttention } from '../domain/delivery-method';
import { fulfilmentStage } from '../domain/fulfilment-stage';
import type { FreeDeliveryReason, Fulfilment } from '../domain/order';
import {
  formatSellerOrderReference,
  type OrderReferenceCode,
  type ParsedOrderReference,
} from '../domain/order-reference';
import { costOverCapWhere } from './fulfilment-stage-where';
import { sellerOrderReferenceWhere } from './order-reference-where';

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
  freeDeliveryReason: true,
  shippingTaxAmount: true,
  shippingTaxInclusive: true,
  order: { select: { currency: true } },
} as const;

/** The quote frozen on the seller order: all of its columns or none (CHECK). */
function quoteOf(row: {
  readonly deliveryQuoteId: string | null;
  readonly deliveryQuoteFleet: string | null;
  readonly deliveryQuoteAmount: bigint | null;
  readonly deliveryMarginAmount: bigint | null;
}): DeliveryReportFacts['quote'] {
  if (row.deliveryQuoteId === null) return null;
  if (
    row.deliveryQuoteFleet === null ||
    row.deliveryQuoteAmount === null ||
    row.deliveryMarginAmount === null
  ) {
    throw new Error('ordering: a delivery fact with half a quote');
  }
  return {
    quoteId: row.deliveryQuoteId,
    fleet: row.deliveryQuoteFleet,
    amount: row.deliveryQuoteAmount,
    margin: row.deliveryMarginAmount,
  };
}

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
          deliveryMethod: { not: 'pickup' },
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
      // The WHERE keeps paid seller orders only.
      if (row.paidAt === null) throw new Error('ordering: a delivery fact without a payment time');
      const fulfilment = row.fulfilment as Fulfilment;
      return {
        orderId: row.orderId as Id<'Order'>,
        sellerOrderId: row.id as Id<'SellerOrder'>,
        sellerId: row.sellerId as Id<'Seller'>,
        currency: row.order.currency,
        paidAt: toInstant(row.paidAt),
        // The method is one of the closed list (CHECK), and the WHERE leaves pickup out.
        deliveryMethod: row.deliveryMethod as DeliveryReportFacts['deliveryMethod'],
        stage: fulfilmentStage({ ...row, fulfilment }),
        fulfilment,
        // The CHECKs hold the attention and the discount's reason to their closed lists.
        attention: row.deliveryAttention as DeliveryAttention | null,
        cancelledAt: orNull(row.cancelledAt),
        refundedInFull: row.refundedInFull,
        courierBookedAt: orNull(row.courierBookedAt),
        quote: quoteOf(row),
        // A tax on top of the price is part of what the buyer is charged for delivery.
        price:
          row.shippingTaxInclusive === false
            ? row.shippingAmount + (row.shippingTaxAmount ?? 0n)
            : row.shippingAmount,
        discount: row.shippingDiscountAmount,
        freeDeliveryReason: row.freeDeliveryReason as FreeDeliveryReason | null,
        refunded: refunded.get(row.id) ?? 0n,
      };
    });
  }

  async referencesOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly SellerOrderReference[]> {
    if (sellerOrderIds.length === 0) return [];
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: { marketId: market.marketId, id: { in: [...sellerOrderIds] } },
      select: { id: true, position: true, order: { select: { reference: true } } },
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => ({
      sellerOrderId: row.id as Id<'SellerOrder'>,
      reference: formatSellerOrderReference(
        row.order.reference as OrderReferenceCode,
        row.position,
      ),
    }));
  }

  async rowsOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly Omit<DeliveryRowLabel, 'customer'>[]> {
    if (sellerOrderIds.length === 0) return [];
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: { marketId: market.marketId, id: { in: [...sellerOrderIds] } },
      select: {
        id: true,
        position: true,
        fallbackOverCapAt: true,
        fulfilment: true,
        cancelledAt: true,
        refundedInFull: true,
        order: { select: { reference: true, accountId: true } },
      },
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => {
      // The rule of `costOverCapWhere`.
      const open =
        row.fulfilment !== 'delivered' && row.cancelledAt === null && !row.refundedInFull;
      return {
        sellerOrderId: row.id as Id<'SellerOrder'>,
        reference: formatSellerOrderReference(
          row.order.reference as OrderReferenceCode,
          row.position,
        ),
        accountId: row.order.accountId as Id<'Account'>,
        costOverCap: row.fallbackOverCapAt === null ? null : open ? 'open' : 'closed',
      };
    });
  }

  matching(
    market: MarketContext,
    by: ParsedOrderReference | { readonly accountIds: readonly Id<'Account'>[] },
    limit: number,
  ): Promise<readonly Id<'SellerOrder'>[]> {
    return this.idsWhere(
      market,
      'accountIds' in by
        ? { order: { marketId: market.marketId, accountId: { in: [...by.accountIds] } } }
        : sellerOrderReferenceWhere(by),
      limit,
    );
  }

  overCostCap(market: MarketContext, limit: number): Promise<readonly Id<'SellerOrder'>[]> {
    return this.idsWhere(market, costOverCapWhere, limit);
  }

  private async idsWhere(
    market: MarketContext,
    where: object,
    limit: number,
  ): Promise<readonly Id<'SellerOrder'>[]> {
    const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
      where: {
        marketId: market.marketId,
        AND: [{ paidAt: { not: null }, deliveryMethod: { not: 'pickup' } }, where],
      },
      select: { id: true },
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map((row) => row.id as Id<'SellerOrder'>);
  }
}
