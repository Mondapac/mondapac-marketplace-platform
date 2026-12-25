import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { DiscountUseFact, DiscountUseStore } from '../application/ports/discount-use-store';
import { ReportingFactConflict } from '../application/ports/fact-store';
import type { DiscountUseRow } from '../domain/discount-use';
import { dayToDate } from './prisma-fact-store';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

const keyOf = (row: { readonly discountKey: string; readonly partId: string }): string =>
  `${row.discountKey} ${row.partId}`;

/** What a later read may change, and nothing else (the UPDATE grant holds the same columns). */
const measuresOf = (row: DiscountUseRow) => ({
  released: row.released,
  returnedSellerShare: row.returnedSellerShare,
  returnedPlatformShare: row.returnedPlatformShare,
});

/**
 * {@link DiscountUseStore} on `reporting.discount_uses`, through `PrismaService.tx(market)` with
 * `marketId` in every `where`. An order's rows are written together, so a stored order has all of
 * them; a row whose measures did not change is not written again.
 */
export class PrismaDiscountUseStore implements DiscountUseStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly now: () => Temporal.Instant,
  ) {}

  async put(market: MarketContext, facts: readonly DiscountUseFact[]): Promise<void> {
    if (facts.length === 0) return;
    const client = this.prisma.tx(market);
    // Order id order, so two units write in one order.
    const sorted = [...facts].sort((a, b) => (a.orderId < b.orderId ? -1 : 1));
    const read = async () => {
      const rows = await client.reportingDiscountUse.findMany({
        where: {
          marketId: market.marketId,
          orderId: { in: sorted.map((fact) => fact.orderId) },
        },
        select: {
          discountKey: true,
          partId: true,
          orderId: true,
          currency: true,
          confirmedAt: true,
          amount: true,
          sellerShare: true,
          released: true,
          returnedSellerShare: true,
          returnedPlatformShare: true,
        },
      });
      const orders = new Map<string, Map<string, (typeof rows)[number]>>();
      for (const row of rows) {
        const own = orders.get(row.orderId) ?? new Map<string, (typeof rows)[number]>();
        orders.set(row.orderId, own.set(keyOf(row), row));
      }
      return orders;
    };
    let stored = await read();
    const data = sorted
      .filter((fact) => !stored.has(fact.orderId))
      .flatMap((fact) =>
        fact.rows.map((row) => ({
          marketId: market.marketId,
          tenantId: market.tenantId,
          discountKey: row.discountKey,
          partId: row.partId,
          orderId: row.orderId,
          sellerOrderId: row.sellerOrderId,
          sellerId: row.sellerId,
          kind: row.kind,
          currency: row.currency,
          confirmedAt: toDate(row.confirmedAt),
          confirmedDay: dayToDate(fact.confirmedDay),
          onDelivery: row.onDelivery,
          orderMark: row.orderMark,
          useMark: row.useMark,
          amount: row.amount,
          sellerShare: row.sellerShare,
          platformShare: row.platformShare,
          salesAmount: row.salesAmount,
          ...measuresOf(row),
          readAt: toDate(fact.readAt),
          recordedAt: toDate(this.now()),
        })),
      );
    if (data.length > 0) {
      const created = await client.reportingDiscountUse.createMany({ data, skipDuplicates: true });
      // Another unit wrote one of them first (and has committed, since the insert waited for it):
      // read again, so that the later of the two reads wins below.
      if (created.count < data.length) stored = await read();
    }
    for (const fact of sorted) {
      const rows = stored.get(fact.orderId);
      if (rows === undefined) continue;
      if (rows.size !== fact.rows.length) {
        throw new ReportingFactConflict('discount-use', fact.orderId);
      }
      for (const row of fact.rows) {
        const own = rows.get(keyOf(row));
        if (
          own === undefined ||
          own.currency !== row.currency ||
          own.amount !== row.amount ||
          own.sellerShare !== row.sellerShare ||
          own.confirmedAt.getTime() !== row.confirmedAt.epochMilliseconds
        ) {
          throw new ReportingFactConflict('discount-use', fact.orderId);
        }
        if (
          own.released === row.released &&
          own.returnedSellerShare === row.returnedSellerShare &&
          own.returnedPlatformShare === row.returnedPlatformShare
        ) {
          continue;
        }
        // Nothing to do when a later read is stored: count 0 is not an error.
        await client.reportingDiscountUse.updateMany({
          where: {
            marketId: market.marketId,
            discountKey: row.discountKey,
            partId: row.partId,
            readAt: { lte: toDate(fact.readAt) },
          },
          data: { ...measuresOf(row), readAt: toDate(fact.readAt) },
        });
      }
    }
  }
}
