import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PayoutOrderReader } from '../application/ports/payout-order.reader';
import type { LedgerKind } from '../domain/ledger';
import type { BreakdownEntry } from '../domain/payout-breakdown';

/** Seller orders per query: PostgreSQL takes at most 32,767 parameters. */
export const PAYOUT_ORDER_CHUNK = 5000;

const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** {@link PayoutOrderReader} on `ledger_entries`, through its (Market, seller order) index. */
export class PrismaPayoutOrderReader implements PayoutOrderReader {
  constructor(private readonly prisma: PrismaService) {}

  async entriesOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    currency: string,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly BreakdownEntry[]> {
    const tx = this.prisma.tx(market);
    const entries: BreakdownEntry[] = [];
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
      for (const row of rows) {
        entries.push({
          sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
          orderId: row.orderId as Id<'Order'>,
          kind: row.kind as LedgerKind,
          amountMinor: row.amount,
          rateBps: row.rateBps,
          occurredAt: toInstant(row.occurredAt),
          recordedAt: toInstant(row.recordedAt),
        });
      }
    }
    return entries;
  }
}
