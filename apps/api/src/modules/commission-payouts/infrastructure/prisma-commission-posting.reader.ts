import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CommissionPostingReader } from '../application/ports/commission-documents';
import { COMMISSION_TAX_KINDS, type CommissionPosting } from '../domain/commission-document';
import type { LedgerKind } from '../domain/ledger';
import { PAYOUT_ORDER_CHUNK } from './prisma-payout-order.reader';

/** The most the statement answers; the next invoice takes the rest. */
const MAX_COMMISSION_OUTSIDE = 1000;

function* chunksOf<T>(all: readonly T[]): Generator<T[]> {
  for (let start = 0; start < all.length; start += PAYOUT_ORDER_CHUNK) {
    yield all.slice(start, start + PAYOUT_ORDER_CHUNK);
  }
}

/** {@link CommissionPostingReader} on `ledger_entries` and `payout_items`. Reads only. */
export class PrismaCommissionPostingReader implements CommissionPostingReader {
  constructor(private readonly prisma: PrismaService) {}

  async hasTaxedCommission(market: MarketContext, sellerId: Id<'Seller'>, currency: string) {
    const row = await this.prisma.tx(market).commissionPayoutsLedgerEntry.findFirst({
      where: {
        ...{ marketId: market.marketId, sellerId, currency },
        kind: { in: [...COMMISSION_TAX_KINDS] },
      },
      select: { id: true },
    });
    return row !== null;
  }

  async *postingsOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    currency: string,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): AsyncGenerator<ReadonlyMap<string, readonly CommissionPosting[]>> {
    for (const ids of chunksOf(sellerOrderIds)) {
      const rows = await this.prisma.tx(market).commissionPayoutsLedgerEntry.findMany({
        where: { marketId: market.marketId, sellerId, currency, sellerOrderId: { in: ids } },
        select: {
          sellerOrderId: true,
          orderId: true,
          kind: true,
          amount: true,
          rateBps: true,
          baseAmount: true,
          sourceId: true,
          occurredAt: true,
          recordedAt: true,
        },
        orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
      });
      const byOrder = new Map<string, CommissionPosting[]>();
      for (const row of rows) {
        const entry: CommissionPosting = {
          sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
          orderId: row.orderId as Id<'Order'>,
          kind: row.kind as LedgerKind,
          amountMinor: row.amount,
          rateBps: row.rateBps,
          baseAmount: row.baseAmount,
          sourceId: row.sourceId,
          occurredAtMs: row.occurredAt.getTime(),
          recordedAtMs: row.recordedAt.getTime(),
        };
        const known = byOrder.get(row.sellerOrderId);
        if (known === undefined) byOrder.set(row.sellerOrderId, [entry]);
        else known.push(entry);
      }
      yield byOrder;
    }
  }

  async ordersOutsidePayouts(market: MarketContext, sellerId: Id<'Seller'>, currency: string) {
    const rows = await this.prisma.namedQuery(market, 'commission-payouts.commission-outside', {
      ...{ sellerId, currency, limit: MAX_COMMISSION_OUTSIDE },
    });
    return rows.map((row) => row.sellerOrderId as Id<'SellerOrder'>);
  }

  async heldByPayouts(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    const held = new Set<string>();
    for (const ids of chunksOf(sellerOrderIds)) {
      const rows = await this.prisma.tx(market).commissionPayoutsPayoutItem.findMany({
        where: { marketId: market.marketId, sellerOrderId: { in: ids }, freedAt: null },
        select: { sellerOrderId: true },
      });
      for (const { sellerOrderId } of rows) held.add(sellerOrderId);
    }
    return held;
  }
}
