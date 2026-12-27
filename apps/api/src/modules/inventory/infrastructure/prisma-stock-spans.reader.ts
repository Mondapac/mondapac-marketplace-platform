import { spansOn, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext, OnOffStep } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { StockSpansReader } from '../application/ports/stock-spans.reader';
import {
  sellUnitKeyOf,
  type InStockSpansMap,
  type SellUnitKey,
} from '../contracts/inventory.facade';

/**
 * The most changes of one unit since `from` that are loaded. Buyers' pages ask for this, and a seller
 * can write changes at will: a unit with more is left out, and its neighbours in the batch are not.
 */
export const MAX_STOCK_CHANGES = 200;

/**
 * {@link StockSpansReader} on `inventory.availability_changes`. Of each history the rows since `from`
 * and the last one before it are loaded; PostgreSQL finds that one among the unit's older rows. A
 * history whose last state is not the present status has a gap: that unit is left out too.
 */
export class PrismaStockSpansReader implements StockSpansReader {
  constructor(private readonly prisma: PrismaService) {}

  async read(
    market: MarketContext,
    keys: readonly SellUnitKey[],
    from: Temporal.Instant,
  ): Promise<InStockSpansMap> {
    const tx = this.prisma.tx(market);
    const since = new Date(from.epochMilliseconds);
    const units = {
      marketId: market.marketId,
      offerId: { in: [...new Set(keys.map((key) => key.offerId))] },
      variantId: { in: [...new Set(keys.map((key) => key.variantId))] },
    };
    const signals = await tx.inventoryAvailabilitySignal.findMany({
      where: units,
      select: { offerId: true, variantId: true, status: true },
    });
    if (signals.length === 0) return new Map();
    const last = await tx.inventoryAvailabilityChange.groupBy({
      by: ['offerId', 'variantId'],
      where: { ...units, changedAt: { lt: since } },
      _max: { signalVersion: true },
    });
    const busy = await tx.inventoryAvailabilityChange.groupBy({
      by: ['offerId', 'variantId'],
      where: { ...units, changedAt: { gte: since } },
      having: { signalVersion: { _count: { gt: MAX_STOCK_CHANGES } } },
    });
    const rows = await tx.inventoryAvailabilityChange.findMany({
      where: {
        ...units,
        NOT: busy.map(({ offerId, variantId }) => ({ offerId, variantId })),
        OR: [
          { changedAt: { gte: since } },
          ...last.map((row) => ({
            offerId: row.offerId,
            variantId: row.variantId,
            signalVersion: row._max.signalVersion!,
          })),
        ],
      },
      select: { offerId: true, variantId: true, available: true, changedAt: true },
      orderBy: [{ offerId: 'asc' }, { variantId: 'asc' }, { signalVersion: 'asc' }],
    });
    const keyOf = (row: { readonly offerId: string; readonly variantId: string }) =>
      sellUnitKeyOf(row as SellUnitKey);
    const steps = new Map<string, OnOffStep[]>();
    for (const row of rows) {
      const step = {
        at: Temporal.Instant.fromEpochMilliseconds(row.changedAt.getTime()),
        on: row.available,
      };
      const known = steps.get(keyOf(row));
      if (known === undefined) steps.set(keyOf(row), [step]);
      else known.push(step);
    }
    const wanted = new Set(keys.map(sellUnitKeyOf));
    for (const unit of busy) wanted.delete(keyOf(unit));
    const answer = new Map<string, ReturnType<typeof spansOn>>();
    for (const signal of signals) {
      const key = keyOf(signal);
      const history = steps.get(key) ?? [];
      if (!wanted.has(key) || history.at(-1)?.on !== (signal.status !== 'out')) continue;
      answer.set(key, spansOn(history, from));
    }
    return answer;
  }
}
