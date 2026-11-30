import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { MAX_STOCK_ITEM_IDS } from './lock-limits';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { HeldByState } from '../application/ports/reservation.repository';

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
  const byState = await heldByStateOf(prisma, market, stockItemIds, now);
  const held = new Map<Id<'StockItem'>, number>(stockItemIds.map((id) => [id, 0] as const));
  for (const [id, split] of byState) held.set(id, split.active + split.committed);
  return held;
}

/**
 * The same statement as {@link heldQuantitiesOf}, kept apart by state: the live ACTIVE (unpaid)
 * part and the COMMITTED (paid) part. The reserve unit reads it once and derives the held sum and
 * the base of the cross-account cap (gap 5, option 5A) from it. Items with nothing held answer 0.
 */
export async function heldByStateOf(
  prisma: PrismaService,
  market: MarketContext,
  stockItemIds: readonly Id<'StockItem'>[],
  now: Temporal.Instant,
): Promise<ReadonlyMap<Id<'StockItem'>, HeldByState>> {
  const held = new Map<Id<'StockItem'>, { active: number; committed: number }>(
    stockItemIds.map((id) => [id, { active: 0, committed: 0 }] as const),
  );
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
      const split = held.get(id) ?? { active: 0, committed: 0 };
      const quantity = row._sum.quantity ?? 0;
      if (row.state === 'committed') split.committed += quantity;
      else split.active += quantity;
      held.set(id, split);
    }
  }
  return held;
}

/**
 * The units of each item's ACTIVE lines, not yet expired at `now`, that were placed after
 * `placedAfter` (gap 5, option 5A: the lines still in the counting window). An ACTIVE line's
 * `state_changed_at` is its placement instant and never moves while it stays ACTIVE, so a change
 * of the Market's reservation duration does not shift the window. `state = 'active'` and the
 * `expires_at` range are the held index's conditions; `state_changed_at` is a filter on the few
 * live lines of a low item. Items with none answer 0.
 */
export async function countedUnpaidOf(
  prisma: PrismaService,
  market: MarketContext,
  stockItemIds: readonly Id<'StockItem'>[],
  now: Temporal.Instant,
  placedAfter: Temporal.Instant,
): Promise<ReadonlyMap<Id<'StockItem'>, number>> {
  const counted = new Map<Id<'StockItem'>, number>(stockItemIds.map((id) => [id, 0] as const));
  const unique = [...new Set(stockItemIds)];
  for (let at = 0; at < unique.length; at += MAX_IN_LIST) {
    const rows = await prisma.tx(market).inventoryReservationLine.groupBy({
      by: ['stockItemId'],
      _sum: { quantity: true },
      where: {
        marketId: market.marketId,
        stockItemId: { in: unique.slice(at, at + MAX_IN_LIST) },
        state: 'active',
        expiresAt: { gt: new Date(now.epochMilliseconds) },
        stateChangedAt: { gt: new Date(placedAfter.epochMilliseconds) },
      },
    });
    for (const row of rows) {
      counted.set(row.stockItemId as Id<'StockItem'>, row._sum.quantity ?? 0);
    }
  }
  return counted;
}
