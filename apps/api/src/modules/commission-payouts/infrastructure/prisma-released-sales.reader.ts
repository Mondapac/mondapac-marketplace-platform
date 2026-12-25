import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ReleasedSalesReader } from '../application/ports/released-sales.reader';
import type {
  ReleasedSales,
  ReleasedSalesQuery,
} from '../contracts/commission-payouts-released-sales.facade';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
/** Seller orders whose ledger rows are summed in one read. */
const PAGE = 500;
const KINDS = ['sale', 'refund-sale', 'dispute-debit', 'dispute-reinstate'] as const;

/**
 * {@link ReleasedSalesReader} on the anchors, holds, dispute decisions and ledger rows of the
 * module. A refund the platform paid for has no ledger row; its goods are taken off from
 * `platform_borne_refunds`. The rules are those of `SellerOrderPayoutAnchorQuery`: held or not yet eligible waits, a
 * chargeback that was lost or decided takes the seller order out.
 */
export class PrismaReleasedSalesReader implements ReleasedSalesReader {
  constructor(private readonly prisma: PrismaService) {}

  async read(
    market: MarketContext,
    query: ReleasedSalesQuery,
    now: Temporal.Instant,
  ): Promise<ReleasedSales> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, sellerId: query.sellerId };
    const holds = await tx.commissionPayoutsPayoutHold.findMany({
      where: { ...scope, releasedAt: null },
      select: { sellerOrderId: true },
    });
    const held = new Set(holds.map((hold) => hold.sellerOrderId));
    const decisions = await tx.commissionPayoutsDisputeDecision.findMany({
      where: scope,
      select: { sellerOrderId: true },
    });
    const lost = new Set(decisions.map((decision) => decision.sellerOrderId));

    let soldMinor = 0n;
    let waiting = false;
    let after: string | undefined;
    for (;;) {
      const anchors = await tx.commissionPayoutsEligibilityAnchor.findMany({
        where: {
          ...scope,
          // Never before the delivery, so the index on `eligible_at` narrows the read.
          eligibleAt: { gte: toDate(query.deliveredFrom) },
          deliveredAt: { gte: toDate(query.deliveredFrom), lt: toDate(query.deliveredBefore) },
          ...(after === undefined ? {} : { sellerOrderId: { gt: after } }),
        },
        select: { sellerOrderId: true, eligibleAt: true },
        orderBy: { sellerOrderId: 'asc' },
        take: PAGE,
      });
      const open = anchors.filter((anchor) => !lost.has(anchor.sellerOrderId));
      const released = open.filter(
        (anchor) =>
          anchor.eligibleAt.getTime() <= now.epochMilliseconds &&
          !held.has(null) &&
          !held.has(anchor.sellerOrderId),
      );
      if (released.length < open.length) waiting = true;
      soldMinor += await this.soldOf(
        market,
        query,
        released.map((anchor) => anchor.sellerOrderId),
      );
      after = anchors.at(-1)?.sellerOrderId;
      if (anchors.length < PAGE) return { soldMinor, waiting };
    }
  }

  private async soldOf(
    market: MarketContext,
    query: ReleasedSalesQuery,
    sellerOrderIds: readonly string[],
  ): Promise<bigint> {
    if (sellerOrderIds.length === 0) return 0n;
    const sums = await this.prisma.tx(market).commissionPayoutsLedgerEntry.groupBy({
      by: ['sellerOrderId', 'kind'],
      where: {
        marketId: market.marketId,
        sellerId: query.sellerId,
        sellerOrderId: { in: [...sellerOrderIds] },
        currency: query.currency,
        kind: { in: [...KINDS] },
      },
      _sum: { amount: true },
    });
    const borne = await this.prisma.tx(market).commissionPayoutsPlatformBorneRefund.groupBy({
      by: ['sellerOrderId'],
      where: {
        marketId: market.marketId,
        sellerId: query.sellerId,
        sellerOrderId: { in: [...sellerOrderIds] },
        currency: query.currency,
      },
      _sum: { goodsAmount: true },
    });
    const refundedByPlatform = new Map(
      borne.map((sum) => [sum.sellerOrderId, sum._sum.goodsAmount ?? 0n]),
    );
    const orders = new Map<string, Partial<Record<string, bigint>>>();
    for (const sum of sums) {
      const kinds = orders.get(sum.sellerOrderId) ?? {};
      orders.set(sum.sellerOrderId, { ...kinds, [sum.kind]: sum._sum.amount ?? 0n });
    }
    let sold = 0n;
    for (const [sellerOrderId, order] of orders) {
      if ((order['dispute-debit'] ?? 0n) > (order['dispute-reinstate'] ?? 0n)) continue;
      const net =
        (order.sale ?? 0n) -
        (order['refund-sale'] ?? 0n) -
        (refundedByPlatform.get(sellerOrderId) ?? 0n);
      if (net > 0n) sold += net;
    }
    return sold;
  }
}
