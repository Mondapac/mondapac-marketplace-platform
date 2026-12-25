import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  OrderDiscountsReader,
  RepeatBuyersPage,
} from '../application/ports/order-discounts.reader';
import { reportAmount } from '../application/report-facts';
import type { OrderDiscountFacts } from '../contracts/ordering-reporting.facade';
import type { LossBearer } from '../domain/refund';
import {
  addShares,
  NO_SHARES,
  returnedDiscountOf,
  type ReturnedUnits,
} from '../domain/returned-discount';

const HOUR_MS = 3_600_000;
const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group === undefined) groups.set(keyOf(row), [row]);
    else group.push(row);
  }
  return groups;
}

/**
 * {@link OrderDiscountsReader}, with `market_id` in every statement. The facts read the seller
 * orders (by the `(market_id, order_id, seller_id)` key), their lines and succeeded refunds (by the
 * `(market_id, seller_order_id)` indexes) and the refunds' lines (by primary key). The buyers come
 * from `buyer_first_orders` by `(market_id, first_order_at)`, their other orders by
 * `(market_id, account_id, created_at)`. No account id leaves this class but the cursor.
 */
export class PrismaOrderDiscountsReader implements OrderDiscountsReader {
  constructor(private readonly prisma: PrismaService) {}

  async factsOf(
    market: MarketContext,
    orderIds: readonly Id<'Order'>[],
  ): Promise<readonly OrderDiscountFacts[]> {
    if (orderIds.length === 0) return [];
    const tx = this.prisma.tx(market);
    const marketId = market.marketId;
    const parts = await tx.orderingSellerOrder.findMany({
      where: { marketId, orderId: { in: [...orderIds] } },
      select: { id: true, orderId: true, sellerId: true },
      orderBy: { id: 'asc' },
    });
    if (parts.length === 0) return [];
    const partIds = parts.map((part) => part.id);
    const [lineRows, refundRows] = await Promise.all([
      tx.orderingOrderLine.findMany({
        where: { marketId, sellerOrderId: { in: partIds } },
        select: {
          id: true,
          sellerOrderId: true,
          quantity: true,
          lineAmount: true,
          discountAmount: true,
          discountSellerShare: true,
          discountPlatformShare: true,
          taxAmount: true,
          taxInclusive: true,
        },
      }),
      tx.orderingRefund.findMany({
        where: { marketId, sellerOrderId: { in: partIds }, state: 'succeeded' },
        select: { id: true, sellerOrderId: true, lossBearer: true },
      }),
    ]);
    const refundLineRows =
      refundRows.length === 0
        ? []
        : await tx.orderingRefundLine.findMany({
            where: { marketId, refundId: { in: refundRows.map((refund) => refund.id) } },
            select: { refundId: true, orderLineId: true, quantity: true },
          });
    const linesOf = groupBy(lineRows, (row) => row.sellerOrderId);
    const refundsOf = groupBy(refundRows, (row) => row.sellerOrderId);
    const refundLinesOf = groupBy(refundLineRows, (row) => row.refundId);
    const orders = groupBy(parts, (row) => row.orderId);
    return [...orders]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([orderId, sellerOrders]) => ({
        orderId: orderId as Id<'Order'>,
        sellerOrders: sellerOrders.map((part) => {
          const lines = (linesOf.get(part.id) ?? []).map((row) => ({
            id: row.id,
            quantity: row.quantity,
            sellerShare: row.discountSellerShare,
            platformShare: row.discountPlatformShare,
            goods: reportAmount(
              row.lineAmount - row.discountAmount,
              row.taxAmount,
              row.taxInclusive,
            ).amount,
          }));
          const returned = (refundsOf.get(part.id) ?? []).flatMap((refund): ReturnedUnits[] =>
            (refundLinesOf.get(refund.id) ?? []).map((row) => ({
              orderLineId: row.orderLineId,
              quantity: row.quantity,
              // The CHECK holds it to its closed list.
              lossBearer: refund.lossBearer as LossBearer,
            })),
          );
          return {
            sellerOrderId: part.id as Id<'SellerOrder'>,
            sellerId: part.sellerId as Id<'Seller'>,
            goodsAmount: lines.reduce((sum, line) => sum + line.goods, 0n),
            discount: lines.reduce(addShares, NO_SHARES),
            returned: returnedDiscountOf(lines, returned),
          };
        }),
      }));
  }

  async repeatBuyers(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    withinHours: number,
    after: RepeatBuyersPage['next'],
    limit: number,
  ): Promise<RepeatBuyersPage> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const inWindow = { gte: toDate(window.from), lt: toDate(window.to) };
    const rows = await tx.orderingBuyerFirstOrder.findMany({
      where: {
        ...scope,
        firstOrderAt: inWindow,
        ...(after === null
          ? {}
          : {
              OR: [
                { firstOrderAt: { gt: toDate(after.at) } },
                { firstOrderAt: toDate(after.at), accountId: { gt: after.accountId } },
              ],
            }),
      },
      select: { accountId: true, orderId: true, firstOrderAt: true },
      orderBy: [{ firstOrderAt: 'asc' }, { accountId: 'asc' }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    const first = page[0];
    const last = page[page.length - 1];
    if (first === undefined || last === undefined) return { buyers: 0, boughtAgain: 0, next: null };
    const withinMs = withinHours * HOUR_MS;
    const paid = await tx.orderingOrder.findMany({
      where: {
        ...scope,
        accountId: { in: page.map((row) => row.accountId) },
        confirmedAt: {
          gte: first.firstOrderAt,
          lte: new Date(last.firstOrderAt.getTime() + withinMs),
        },
      },
      select: { id: true, accountId: true, confirmedAt: true },
    });
    const firstOf = new Map(page.map((row) => [row.accountId, row]));
    const again = new Set<string>();
    for (const order of paid) {
      const own = firstOf.get(order.accountId);
      if (own === undefined || own.orderId === order.id || order.confirmedAt === null) continue;
      const later = order.confirmedAt.getTime() - own.firstOrderAt.getTime();
      if (later >= 0 && later <= withinMs) again.add(order.accountId);
    }
    return {
      buyers: page.length,
      boughtAgain: again.size,
      next:
        rows.length > limit
          ? {
              at: Temporal.Instant.fromEpochMilliseconds(last.firstOrderAt.getTime()),
              accountId: last.accountId,
            }
          : null,
    };
  }
}
