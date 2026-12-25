import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { DISCOUNT_USES_BACKFILL_KIND } from '../application/ports/backfill-progress-store';
import type {
  DiscountUseRef,
  MarketingReader,
  RecordedTotals,
} from '../application/ports/discount-use-store';
import {
  DISCOUNT_KINDS,
  type DiscountAmounts,
  type DiscountKind,
  type PromotionTotals,
} from '../domain/discount-cost';
import type { BuyerCounts } from '../domain/new-buyers';
import type { DayRange } from '../domain/period';
import type { DiscountSales } from '../domain/running-discounts';
import { dayToDate } from './prisma-fact-store';

/** The orders one read of their uses names. */
const ORDERS_PER_READ = 1_000;

const ZERO: DiscountAmounts = { amount: 0n, platformShare: 0n, sellerShare: 0n };
const plus = (a: DiscountAmounts, b: DiscountAmounts): DiscountAmounts => ({
  amount: a.amount + b.amount,
  platformShare: a.platformShare + b.platformShare,
  sellerShare: a.sellerShare + b.sellerShare,
});

const daysOf = (range: DayRange) => ({ gte: dayToDate(range.from), lte: dayToDate(range.to) });

/**
 * {@link MarketingReader} on `reporting.discount_uses`, by `(market_id, confirmed_day)`, and
 * `reporting.seller_orders`, by `(market_id, paid_day, seller_id)`: grouped sums in the database,
 * never the rows. `tenant_id` and `currency` are checked on the row, as in the other KPI reads. The
 * reads of one figure are separate snapshots (a read-only unit opens no transaction, ADR-0025).
 */
export class PrismaMarketingReader implements MarketingReader {
  constructor(private readonly prisma: PrismaService) {}

  async historyRead(market: MarketContext): Promise<boolean> {
    const row = await this.prisma.tx(market).reportingBackfillProgress.findFirst({
      where: { marketId: market.marketId, kind: DISCOUNT_USES_BACKFILL_KIND },
      select: { finishedAt: true },
    });
    return row !== null && row.finishedAt !== null;
  }

  async discountTotals(
    market: MarketContext,
    currency: string,
    range: DayRange,
  ): Promise<RecordedTotals> {
    const tx = this.prisma.tx(market);
    const where = {
      marketId: market.marketId,
      tenantId: market.tenantId,
      currency,
      confirmedDay: daysOf(range),
    };
    const [groups, returnedOrders] = await Promise.all([
      tx.reportingDiscountUse.groupBy({
        by: ['kind', 'released', 'discountKey'],
        where,
        _sum: {
          orderMark: true,
          useMark: true,
          sellerShare: true,
          platformShare: true,
          returnedSellerShare: true,
          returnedPlatformShare: true,
        },
      }),
      tx.reportingDiscountUse.groupBy({
        by: ['orderId'],
        where: {
          ...where,
          OR: [{ returnedSellerShare: { gt: 0 } }, { returnedPlatformShare: { gt: 0 } }],
        },
      }),
    ]);
    let kept = { ...ZERO, orders: 0 };
    let released = { ...ZERO, orders: 0 };
    let returnedAmount = 0n;
    const byKind = new Map(
      DISCOUNT_KINDS.map((kind) => [kind as string, { ...ZERO, kind, uses: 0 }]),
    );
    const promotions: PromotionTotals[] = [];
    for (const { kind, released: gone, discountKey: key, _sum: sum } of groups) {
      const orders = sum.orderMark ?? 0;
      const returnedSeller = sum.returnedSellerShare ?? 0n;
      const returnedPlatform = sum.returnedPlatformShare ?? 0n;
      const sellerShare = (sum.sellerShare ?? 0n) - returnedSeller;
      const platformShare = (sum.platformShare ?? 0n) - returnedPlatform;
      const amounts = { amount: sellerShare + platformShare, sellerShare, platformShare };
      if (gone) {
        released = { ...plus(released, amounts), orders: released.orders + orders };
        continue;
      }
      const own = byKind.get(kind);
      if (own === undefined) throw new RangeError('unknown discount kind');
      kept = { ...plus(kept, amounts), orders: kept.orders + orders };
      returnedAmount += returnedSeller + returnedPlatform;
      const uses = sum.useMark ?? 0;
      byKind.set(kind, { ...own, ...plus(own, amounts), uses: own.uses + uses });
      if (kind === 'promotion') promotions.push({ key, uses, ...amounts });
    }
    return {
      kept,
      byKind: [...byKind.values()],
      promotions,
      released,
      returned: { orders: returnedOrders.length, amount: returnedAmount },
    };
  }

  async costOfUses(
    market: MarketContext,
    currency: string,
    range: DayRange,
    uses: readonly DiscountUseRef[],
  ): Promise<{ readonly uses: number; readonly amount: bigint }> {
    const tx = this.prisma.tx(market);
    // By order through (market_id, order_id). The keys are asked per promotion, so an order's other
    // discounts are never in the sum.
    const ordersOf = new Map<string, string[]>();
    for (const { key, orderId } of uses) {
      const orders = ordersOf.get(key);
      if (orders === undefined) ordersOf.set(key, [orderId]);
      else orders.push(orderId);
    }
    let total = { uses: 0, amount: 0n };
    for (const [discountKey, orderIds] of ordersOf) {
      for (let start = 0; start < orderIds.length; start += ORDERS_PER_READ) {
        const { _sum: sum } = await tx.reportingDiscountUse.aggregate({
          where: {
            marketId: market.marketId,
            tenantId: market.tenantId,
            currency,
            confirmedDay: daysOf(range),
            released: false,
            orderId: { in: orderIds.slice(start, start + ORDERS_PER_READ) },
            discountKey,
          },
          _sum: {
            useMark: true,
            amount: true,
            returnedSellerShare: true,
            returnedPlatformShare: true,
          },
        });
        total = {
          uses: total.uses + (sum.useMark ?? 0),
          amount:
            total.amount +
            (sum.amount ?? 0n) -
            (sum.returnedSellerShare ?? 0n) -
            (sum.returnedPlatformShare ?? 0n),
        };
      }
    }
    return total;
  }

  async salesByDiscount(
    market: MarketContext,
    currency: string,
    range: DayRange,
  ): Promise<readonly DiscountSales[]> {
    const groups = await this.prisma.tx(market).reportingDiscountUse.groupBy({
      by: ['discountKey', 'kind'],
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        currency,
        confirmedDay: daysOf(range),
        released: false,
      },
      _count: { _all: true, sellerOrderId: true },
      _sum: {
        salesAmount: true,
        amount: true,
        returnedSellerShare: true,
        returnedPlatformShare: true,
      },
    });
    return groups.map((group) => ({
      key: group.discountKey,
      // The CHECK holds it to its closed list.
      kind: group.kind as DiscountKind,
      orders: group._count._all,
      unknownOrders: group._count._all - group._count.sellerOrderId,
      sales: group._sum.salesAmount ?? 0n,
      cost:
        (group._sum.amount ?? 0n) -
        (group._sum.returnedSellerShare ?? 0n) -
        (group._sum.returnedPlatformShare ?? 0n),
    }));
  }

  async buyerCounts(
    market: MarketContext,
    currency: string,
    range: DayRange,
  ): Promise<BuyerCounts> {
    const tx = this.prisma.tx(market);
    const where = {
      marketId: market.marketId,
      tenantId: market.tenantId,
      currency,
      paidDay: daysOf(range),
    };
    const [flags, checkouts] = await Promise.all([
      tx.reportingSellerOrder.groupBy({ by: ['buyerFirstOrder'], where, _count: { _all: true } }),
      tx.reportingSellerOrder.groupBy({
        by: ['orderId'],
        where: { ...where, buyerFirstOrder: true },
      }),
    ]);
    const countOf = (flag: boolean | null): number =>
      flags.find((group) => group.buyerFirstOrder === flag)?._count._all ?? 0;
    return {
      newBuyers: checkouts.length,
      firstOrders: countOf(true),
      repeatOrders: countOf(false),
      unknownOrders: countOf(null),
    };
  }
}
