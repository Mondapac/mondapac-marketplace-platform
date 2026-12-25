import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { OrderSavings, OwnSavingsReader } from '../application/ports/own-savings.reader';
import { savedOnLine } from '../domain/own-savings';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * {@link OwnSavingsReader}, with `market_id` in every statement: the buyer's orders by `(market_id,
 * account_id, created_at)`, their seller orders by `(market_id, order_id, seller_id)`, and the
 * discounted lines and refunds by `(market_id, seller_order_id)`.
 */
export class PrismaOwnSavingsReader implements OwnSavingsReader {
  constructor(private readonly prisma: PrismaService) {}

  async savingsOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    { from, to }: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ): Promise<OrderSavings> {
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const parts = await tx.orderingSellerOrder.findMany({
      where: {
        marketId,
        order: {
          accountId,
          status: 'confirmed',
          confirmedAt: { gte: toDate(from), lt: toDate(to) },
        },
        cancelledAt: null,
        refundedInFull: false,
        OR: [{ discountAmount: { gt: 0n } }, { shippingDiscountAmount: { gt: 0n } }],
      },
      select: {
        id: true,
        discountAmount: true,
        shippingDiscountAmount: true,
        refundedAmount: true,
      },
    });
    const deliveryMinor = parts.reduce((sum, part) => sum + part.shippingDiscountAmount, 0n);
    // Only a part with a refund needs its lines: the others kept the whole discount.
    const whole = parts.filter(({ refundedAmount }) => refundedAmount === 0n);
    const refunded = parts.filter(
      ({ refundedAmount, discountAmount }) => refundedAmount > 0n && discountAmount > 0n,
    );
    let goodsMinor = whole.reduce((sum, part) => sum + part.discountAmount, 0n);
    if (refunded.length > 0) {
      const sellerOrderId = { in: refunded.map(({ id }) => id) };
      const lines = await tx.orderingOrderLine.findMany({
        where: { marketId, sellerOrderId, discountAmount: { gt: 0n } },
        select: { id: true, quantity: true, discountAmount: true },
      });
      const refunds = await tx.orderingRefund.findMany({
        where: { marketId, sellerOrderId, state: { not: 'failed' } },
        select: { id: true },
      });
      const back = await tx.orderingRefundLine.findMany({
        where: { marketId, refundId: { in: refunds.map(({ id }) => id) } },
        select: { orderLineId: true, quantity: true },
      });
      const units = new Map<string, number>();
      for (const { orderLineId, quantity } of back) {
        units.set(orderLineId, (units.get(orderLineId) ?? 0) + quantity);
      }
      goodsMinor += lines.reduce(
        (sum, line) =>
          sum +
          savedOnLine({
            quantity: line.quantity,
            discountMinor: line.discountAmount,
            refundedUnits: units.get(line.id) ?? 0,
          }),
        0n,
      );
    }
    return { goodsMinor, deliveryMinor };
  }
}
