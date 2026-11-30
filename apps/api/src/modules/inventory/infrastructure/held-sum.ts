import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { MAX_STOCK_ITEM_IDS } from './lock-limits';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { UnpaidHolds } from '../application/ports/reservation.repository';

/** Prisma's `where` shape below is a contract: the plan depends on it (data design 4.3). */
const MAX_IN_LIST = MAX_STOCK_ITEM_IDS;

/**
 * The held sum of data design 4.3 (toss-up T1, option A): per stock item, the quantity of lines
 * ACTIVE and not yet expired at `now`, plus COMMITTED lines. `state IN (...)` is mandatory: it
 * becomes the index condition of the held index, so the cost does not grow with history. `now` is
 * the Clock instant, never the database's (ADR-0005). Items with nothing held answer 0.
 */
export async function heldQuantitiesOf(
  prisma: PrismaService,
  market: MarketContext,
  stockItemIds: readonly Id<'StockItem'>[],
  now: Temporal.Instant,
): Promise<ReadonlyMap<Id<'StockItem'>, number>> {
  const held = new Map<Id<'StockItem'>, number>(stockItemIds.map((id) => [id, 0] as const));
  const unique = [...new Set(stockItemIds)];
  for (let at = 0; at < unique.length; at += MAX_IN_LIST) {
    const rows = await prisma.tx(market).inventoryReservationLine.groupBy({
      by: ['stockItemId', 'state'],
      _sum: { quantity: true },
      where: {
        marketId: market.marketId,
        stockItemId: { in: unique.slice(at, at + MAX_IN_LIST) },
        state: { in: ['active', 'committed'] },
        OR: [{ state: 'committed' }, { expiresAt: { gt: new Date(now.epochMilliseconds) } }],
      },
    });
    for (const row of rows) {
      const id = row.stockItemId as Id<'StockItem'>;
      held.set(id, (held.get(id) ?? 0) + (row._sum.quantity ?? 0));
    }
  }
  return held;
}

/**
 * The unpaid holds of each stock item (gap 5, option 5A): `live` is the quantity of ACTIVE lines
 * not yet expired at `now`; `counted` is the part whose `expires_at` is after `countedAfter`, the
 * lines still in the counting window. Both are plain index scans of the held index (same
 * `state = 'active'` condition and an `expires_at` range), so no migration and no new index. Items
 * with nothing held answer zeros.
 */
export async function unpaidHoldsOf(
  prisma: PrismaService,
  market: MarketContext,
  stockItemIds: readonly Id<'StockItem'>[],
  now: Temporal.Instant,
  countedAfter: Temporal.Instant,
): Promise<ReadonlyMap<Id<'StockItem'>, UnpaidHolds>> {
  const unique = [...new Set(stockItemIds)];
  const live = new Map<Id<'StockItem'>, number>(unique.map((id) => [id, 0] as const));
  const counted = new Map<Id<'StockItem'>, number>(unique.map((id) => [id, 0] as const));
  const sumInto = async (
    into: Map<Id<'StockItem'>, number>,
    ids: readonly string[],
    after: Temporal.Instant,
  ) => {
    const rows = await prisma.tx(market).inventoryReservationLine.groupBy({
      by: ['stockItemId'],
      _sum: { quantity: true },
      where: {
        marketId: market.marketId,
        stockItemId: { in: [...ids] },
        state: 'active',
        expiresAt: { gt: new Date(after.epochMilliseconds) },
      },
    });
    for (const row of rows) into.set(row.stockItemId as Id<'StockItem'>, row._sum.quantity ?? 0);
  };
  const latest = Temporal.Instant.compare(countedAfter, now) > 0 ? countedAfter : now;
  for (let at = 0; at < unique.length; at += MAX_IN_LIST) {
    const ids = unique.slice(at, at + MAX_IN_LIST);
    await sumInto(live, ids, now);
    await sumInto(counted, ids, latest);
  }
  return new Map(
    unique.map((id) => [id, { live: live.get(id) ?? 0, counted: counted.get(id) ?? 0 }] as const),
  );
}
