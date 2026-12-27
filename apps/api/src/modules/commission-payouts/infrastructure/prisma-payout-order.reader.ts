import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PayoutOrderReader } from '../application/ports/payout-order.reader';
import type { LedgerKind } from '../domain/ledger';
import type { BreakdownEntry } from '../domain/payout-breakdown';

/** Seller orders per query. With 5,000 PostgreSQL scanned the whole ledger, not the index. */
export const PAYOUT_ORDER_CHUNK = 1000;

/** {@link PayoutOrderReader} on `ledger_entries`, through its (Market, seller order) index. */
export class PrismaPayoutOrderReader implements PayoutOrderReader {
  constructor(private readonly prisma: PrismaService) {}

  async *entriesOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    currency: string,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): AsyncGenerator<readonly BreakdownEntry[]> {
    const tx = this.prisma.tx(market);
    for (let start = 0; start < sellerOrderIds.length; start += PAYOUT_ORDER_CHUNK) {
      const rows = await tx.commissionPayoutsLedgerEntry.findMany({
        where: {
          marketId: market.marketId,
          sellerId,
          currency,
          sellerOrderId: { in: sellerOrderIds.slice(start, start + PAYOUT_ORDER_CHUNK) },
        },
        select: {
          sellerOrderId: true,
          orderId: true,
          kind: true,
          amount: true,
          rateBps: true,
          occurredAt: true,
          recordedAt: true,
        },
      });
      yield rows.map((row): BreakdownEntry => ({
        sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
        orderId: row.orderId as Id<'Order'>,
        kind: row.kind as LedgerKind,
        amountMinor: row.amount,
        rateBps: row.rateBps,
        occurredAtMs: row.occurredAt.getTime(),
        recordedAtMs: row.recordedAt.getTime(),
      }));
    }
  }
}
