import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ChangeSetHolder,
  ChangeSetRepository,
} from '../application/ports/change-set.repository';
import {
  CHANGE_SET_KINDS,
  CHANGE_SET_TARGET_KINDS,
  targetKey,
  type ChangeSet,
  type ChangeSetKind,
  type ChangeSetRow,
  type ChangeSetTarget,
  type ChangeSetTargetKind,
  type StoredChangeSet,
} from '../domain/change-set';

const instantOf = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const dateOf = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** A stored enum value; the table's CHECKs make anything else unreachable. */
function stored<T extends string>(options: readonly T[], value: string, table: string): T {
  if (!(options as readonly string[]).includes(value)) {
    throw new Error(`${table} holds an unknown value "${value}"`);
  }
  return value as T;
}

interface RowRecord {
  rowNo: number;
  targetKind: string;
  offerId: string | null;
  productId: string | null;
  variantId: string;
  sourceId: string | null;
  beforeValue: bigint | null;
  afterValue: bigint;
  currency: string | null;
  baseVersion: number | null;
  sourceLine: number | null;
}

/** The ids a CHECK guarantees for the kind; a missing one is a broken row. */
function required(value: string | null, kind: string): string {
  if (value === null) throw new Error(`assistant.change_set_rows: ${kind} row without its target`);
  return value;
}

function targetOf(row: RowRecord): ChangeSetTarget {
  const kind = stored<ChangeSetTargetKind>(
    CHANGE_SET_TARGET_KINDS,
    row.targetKind,
    'assistant.change_set_rows',
  );
  switch (kind) {
    case 'offer-price':
      return { kind, offerId: required(row.offerId, kind), variantId: row.variantId };
    case 'offer-stock':
      return {
        kind,
        offerId: required(row.offerId, kind),
        variantId: row.variantId,
        sourceId: required(row.sourceId, kind),
      };
    case 'draft-price':
    case 'draft-stock':
      return { kind, productId: required(row.productId, kind), variantId: row.variantId };
  }
}

function rowOf(row: RowRecord): ChangeSetRow {
  return {
    rowNo: row.rowNo,
    target: targetOf(row),
    before: row.beforeValue,
    after: row.afterValue,
    currency: row.currency,
    baseVersion: row.baseVersion,
    sourceLine: row.sourceLine,
  };
}

/** The holder's open set, as a relation filter at `now`. */
const openSetOf = (holder: ChangeSetHolder, now: Temporal.Instant) => ({
  sellerId: holder.sellerId,
  accountId: holder.accountId,
  discardedAt: null,
  expiresAt: { gt: dateOf(now) },
});

/** {@link ChangeSetRepository} on `assistant.change_sets` and `change_set_rows`, by `marketId`. */
export class PrismaChangeSetRepository implements ChangeSetRepository {
  constructor(private readonly prisma: PrismaService) {}

  liveCount(market: MarketContext, sellerId: string, now: Temporal.Instant): Promise<number> {
    return this.prisma.tx(market).assistantChangeSet.count({
      where: {
        marketId: market.marketId,
        sellerId,
        discardedAt: null,
        expiresAt: { gt: dateOf(now) },
      },
    });
  }

  async insert(market: MarketContext, changeSet: ChangeSet): Promise<void> {
    const tx = this.prisma.tx(market);
    await tx.assistantChangeSet.create({
      data: {
        id: changeSet.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId: changeSet.owner.sellerId,
        accountId: changeSet.owner.accountId,
        conversationId: changeSet.owner.conversationId,
        kind: changeSet.kind,
        promptVersion: changeSet.promptVersion,
        rowCount: changeSet.rows.length,
        createdAt: dateOf(changeSet.createdAt),
        expiresAt: dateOf(changeSet.expiresAt),
      },
    });
    await tx.assistantChangeSetRow.createMany({
      data: changeSet.rows.map((row) => {
        const { target } = row;
        return {
          marketId: market.marketId,
          tenantId: market.tenantId,
          changeSetId: changeSet.id,
          rowNo: row.rowNo,
          targetKind: target.kind,
          targetKey: targetKey(target),
          offerId: 'offerId' in target ? target.offerId : null,
          productId: 'productId' in target ? target.productId : null,
          variantId: target.variantId,
          sourceId: target.kind === 'offer-stock' ? target.sourceId : null,
          beforeValue: row.before,
          afterValue: row.after,
          currency: row.currency,
          baseVersion: row.baseVersion,
          sourceLine: row.sourceLine,
        };
      }),
    });
  }

  async find(
    market: MarketContext,
    holder: ChangeSetHolder,
    id: string,
  ): Promise<StoredChangeSet | null> {
    const set = await this.prisma.tx(market).assistantChangeSet.findFirst({
      where: {
        marketId: market.marketId,
        id,
        sellerId: holder.sellerId,
        accountId: holder.accountId,
      },
      include: { rows: { orderBy: { rowNo: 'asc' } } },
    });
    if (set === null) return null;
    return {
      id: set.id,
      owner: {
        sellerId: set.sellerId,
        accountId: set.accountId,
        conversationId: set.conversationId,
      },
      kind: stored<ChangeSetKind>(CHANGE_SET_KINDS, set.kind, 'assistant.change_sets'),
      createdAt: instantOf(set.createdAt),
      expiresAt: instantOf(set.expiresAt),
      promptVersion: set.promptVersion,
      rows: set.rows.map(rowOf),
      discarded: set.discardedAt !== null,
      usedRows: set.rows.filter((row) => row.usedAt !== null).map((row) => row.rowNo),
    };
  }

  async discard(
    market: MarketContext,
    holder: ChangeSetHolder,
    id: string,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const changed = await this.prisma.tx(market).assistantChangeSet.updateMany({
      where: { marketId: market.marketId, id, ...openSetOf(holder, now) },
      data: { discardedAt: dateOf(now) },
    });
    return changed.count === 1;
  }

  async useRow(
    market: MarketContext,
    holder: ChangeSetHolder,
    id: string,
    key: string,
    now: Temporal.Instant,
  ): Promise<ChangeSetRow | null> {
    const tx = this.prisma.tx(market);
    // One UPDATE: the row is unused and its set is the holder's and open. Under READ COMMITTED a
    // second save waiting on the row lock re-checks used_at and changes nothing.
    const changed = await tx.assistantChangeSetRow.updateMany({
      where: {
        marketId: market.marketId,
        changeSetId: id,
        targetKey: key,
        usedAt: null,
        changeSet: openSetOf(holder, now),
      },
      data: { usedAt: dateOf(now) },
    });
    if (changed.count !== 1) return null;
    const row = await tx.assistantChangeSetRow.findFirst({
      where: { marketId: market.marketId, changeSetId: id, targetKey: key },
    });
    return row === null ? null : rowOf(row);
  }

  async purgeExpired(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    const expired = await tx.assistantChangeSet.findMany({
      where: { marketId: market.marketId, expiresAt: { lt: dateOf(before) } },
      orderBy: { expiresAt: 'asc' },
      select: { id: true },
      take: limit,
    });
    if (expired.length === 0) return 0;
    const deleted = await tx.assistantChangeSet.deleteMany({
      where: { marketId: market.marketId, id: { in: expired.map((row) => row.id) } },
    });
    return deleted.count;
  }
}
