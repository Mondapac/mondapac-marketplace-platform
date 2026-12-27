import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Prisma } from '../../../generated/prisma/client';
import type { ConnectionCheckOutcome } from '../../connections/connection-probe';
import type { ConnectionScope } from '../../connections/connection-service';
import type {
  ConnectionAction,
  ConnectionChange,
  ConnectionCheckRecord,
  ConnectionFirstEvent,
  ConnectionHistoryRecord,
  ConnectionRecord,
  ConnectionStore,
  ConnectionValueRecord,
} from '../../connections/connection-store';
import type { PrismaService } from '../prisma.service';

type Hints = Readonly<Record<string, string | null>>;

const dateOf = (at: Temporal.Instant): Date => new Date(at.epochMilliseconds);
const instantOf = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const optional = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : instantOf(date);

/** Takes everything readable out of a set; its row stays. */
const erased = (at: Temporal.Instant) => ({
  wrappedKey: null,
  wrappingKeyId: null,
  sealedFields: Prisma.DbNull,
  erasedAt: dateOf(at),
});

/**
 * {@link ConnectionStore} on the five connection tables (ADR-0080; migrations
 * 20261225189800, 20261225189810, 20261225192500 and 20261225192600). Every statement goes through
 * `tx(market)`, so the market
 * guard pins it to the unit's Market. The tables are reserved to this folder
 * (scripts/check-prisma-boundaries.mjs, CONNECTION_TABLES).
 */
export class PrismaConnectionStore implements ConnectionStore {
  constructor(private readonly prisma: PrismaService) {}

  async list(market: MarketContext): Promise<readonly ConnectionRecord[]> {
    const rows = await this.prisma.tx(market).serviceConnection.findMany({
      where: scopeOf(market),
      orderBy: { service: 'asc' },
    });
    return rows.map(recordOf);
  }

  async find(market: MarketContext, service: string): Promise<ConnectionRecord | null> {
    const row = await this.prisma.tx(market).serviceConnection.findFirst({
      where: { ...scopeOf(market), service },
    });
    return row === null ? null : recordOf(row);
  }

  async values(
    market: MarketContext,
    ids: readonly Id<'ServiceConnectionValue'>[],
  ): Promise<readonly ConnectionValueRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).serviceConnectionValue.findMany({
      where: { ...scopeOf(market), id: { in: [...ids] } },
    });
    return rows.map((row) => ({
      id: row.id as Id<'ServiceConnectionValue'>,
      service: row.service,
      seenVersion: row.seenVersion,
      sealed:
        row.wrappedKey === null || row.wrappingKeyId === null || row.sealedFields === null
          ? null
          : {
              wrappedKey: row.wrappedKey,
              wrappingKeyId: row.wrappingKeyId,
              fields: row.sealedFields as Record<string, string>,
            },
      hints: row.hints as Hints,
      createdAt: instantOf(row.createdAt),
      createdBy: row.createdByAccountId as Id<'Account'>,
      appliedAt: optional(row.appliedAt),
      expiresAt: optional(row.expiresAt),
    }));
  }

  async lock(market: MarketContext, service: string): Promise<void> {
    await this.prisma.namedQuery(market, 'settings.lock-connection', { service });
  }

  async addDraft(market: MarketContext, draft: ConnectionValueRecord): Promise<void> {
    if (draft.sealed === null || draft.expiresAt === null) throw new TypeError('Not a draft');
    const values = this.prisma.tx(market).serviceConnectionValue;
    await values.updateMany({
      where: { ...scopeOf(market), service: draft.service, appliedAt: null, erasedAt: null },
      data: erased(draft.createdAt),
    });
    await values.create({
      data: {
        ...scopeOf(market),
        id: draft.id,
        service: draft.service,
        seenVersion: draft.seenVersion,
        wrappedKey: draft.sealed.wrappedKey,
        wrappingKeyId: draft.sealed.wrappingKeyId,
        sealedFields: { ...draft.sealed.fields },
        hints: { ...draft.hints },
        createdAt: dateOf(draft.createdAt),
        createdByAccountId: draft.createdBy,
        expiresAt: dateOf(draft.expiresAt),
      },
      select: { id: true },
    });
  }

  async apply(
    market: MarketContext,
    { record, previousExpiresAt }: ConnectionChange,
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const scope = scopeOf(market);
    const { service, version, currentValueId, previousValueId, confirmedValueId } = record;
    const at = dateOf(record.updatedAt);
    const next = {
      version,
      lastAction: record.lastAction,
      currentValueId,
      previousValueId,
      confirmedValueId,
      updatedAt: at,
      updatedByAccountId: record.updatedBy,
    };
    // A first row that another change made in between is skipped, not an error.
    const { count } =
      version === 1
        ? await tx.serviceConnection.createMany({
            data: [{ ...scope, service, id: record.id, scope: record.scope, ...next }],
            skipDuplicates: true,
          })
        : await tx.serviceConnection.updateMany({
            where: { ...scope, service, version: version - 1 },
            data: next,
          });
    if (count !== 1) return false;
    if (currentValueId !== null) {
      const where = { ...scope, id: currentValueId, erasedAt: null };
      await tx.serviceConnectionValue.updateMany({
        where: { ...where, appliedAt: null },
        data: { appliedAt: at },
      });
      const kept = await tx.serviceConnectionValue.updateMany({ where, data: { expiresAt: null } });
      if (kept.count !== 1) return false;
    }
    if (previousValueId !== null) {
      if (previousExpiresAt === null) throw new TypeError('A kept set needs an end');
      await tx.serviceConnectionValue.updateMany({
        where: { ...scope, id: previousValueId, erasedAt: null },
        data: { expiresAt: dateOf(previousExpiresAt) },
      });
    }
    // Older sets and open drafts: a change ends every draft that was made before it.
    const keep = [currentValueId, previousValueId].filter((id) => id !== null);
    await tx.serviceConnectionValue.updateMany({
      where: { ...scope, service, erasedAt: null, id: { notIn: keep } },
      data: erased(record.updatedAt),
    });
    await tx.serviceConnectionHistory.create({
      data: {
        ...scope,
        service,
        version,
        action: record.lastAction,
        valueId: currentValueId,
        changedAt: at,
        changedByAccountId: record.updatedBy,
      },
      select: { version: true },
    });
    return true;
  }

  async eraseExpired(market: MarketContext, now: Temporal.Instant): Promise<number> {
    const { count } = await this.prisma.tx(market).serviceConnectionValue.updateMany({
      where: { ...scopeOf(market), erasedAt: null, expiresAt: { lte: dateOf(now) } },
      data: erased(now),
    });
    return count;
  }

  async history(
    market: MarketContext,
    service: string,
    limit: number,
  ): Promise<readonly ConnectionHistoryRecord[]> {
    const rows = await this.prisma.tx(market).serviceConnectionHistory.findMany({
      where: { ...scopeOf(market), service },
      orderBy: { version: 'desc' },
      take: limit,
    });
    const ids = rows.flatMap(({ valueId }) => (valueId === null ? [] : [valueId]));
    const values = await this.prisma.tx(market).serviceConnectionValue.findMany({
      where: { ...scopeOf(market), id: { in: ids } },
      select: { id: true, hints: true },
    });
    const hints = new Map(values.map((row) => [row.id, row.hints as Hints]));
    return rows.map((row) => ({
      version: row.version,
      action: row.action as ConnectionAction,
      hints: row.valueId === null ? null : (hints.get(row.valueId) ?? null),
      changedAt: instantOf(row.changedAt),
      changedBy: row.changedByAccountId as Id<'Account'>,
    }));
  }

  async checks(
    market: MarketContext,
    valueIds: readonly Id<'ServiceConnectionValue'>[],
  ): Promise<readonly ConnectionCheckRecord[]> {
    const rows = await this.prisma.tx(market).serviceConnectionCheck.findMany({
      where: { ...scopeOf(market), OR: [{ valueId: { in: [...valueIds] } }, { valueId: null }] },
    });
    return rows.map((row) => ({
      service: row.service,
      valueId: row.valueId as Id<'ServiceConnectionValue'> | null,
      outcome: row.outcome as ConnectionCheckOutcome,
      checkedAt: instantOf(row.checkedAt),
      checkedBy: row.checkedByAccountId as Id<'Account'>,
    }));
  }

  async saveCheck(
    market: MarketContext,
    id: Id<'ServiceConnectionCheck'>,
    { service, valueId, outcome, checkedAt, checkedBy }: ConnectionCheckRecord,
  ): Promise<void> {
    const checks = this.prisma.tx(market).serviceConnectionCheck;
    const set = { ...scopeOf(market), service, valueId };
    const last = { outcome, checkedAt: dateOf(checkedAt), checkedByAccountId: checkedBy };
    // The first row of a set that two tests write at once: one is skipped, then updated.
    await checks.createMany({ data: [{ ...set, id, ...last }], skipDuplicates: true });
    await checks.updateMany({ where: set, data: last });
  }

  async firstEvents(
    market: MarketContext,
    valueIds: readonly Id<'ServiceConnectionValue'>[],
  ): Promise<readonly ConnectionFirstEvent[]> {
    const rows = await this.prisma.tx(market).serviceConnectionEvent.findMany({
      where: { ...scopeOf(market), valueId: { in: [...valueIds] } },
    });
    return rows.map((row) => ({
      service: row.service,
      field: row.field,
      valueId: row.valueId as Id<'ServiceConnectionValue'>,
      firstEventAt: instantOf(row.firstEventAt),
    }));
  }

  async saveFirstEvent(
    market: MarketContext,
    id: Id<'ServiceConnectionEvent'>,
    { service, field, valueId, firstEventAt }: ConnectionFirstEvent,
  ): Promise<void> {
    await this.prisma.tx(market).serviceConnectionEvent.createMany({
      data: [
        { ...scopeOf(market), id, service, field, valueId, firstEventAt: dateOf(firstEventAt) },
      ],
      skipDuplicates: true,
    });
  }
}

const scopeOf = ({ marketId, tenantId }: MarketContext) => ({ marketId, tenantId });

function recordOf(row: {
  readonly id: string;
  readonly service: string;
  readonly scope: string;
  readonly version: number;
  readonly lastAction: string;
  readonly currentValueId: string | null;
  readonly previousValueId: string | null;
  readonly confirmedValueId: string | null;
  readonly updatedAt: Date;
  readonly updatedByAccountId: string;
}): ConnectionRecord {
  return {
    id: row.id as Id<'ServiceConnection'>,
    service: row.service,
    scope: row.scope as ConnectionScope,
    version: row.version,
    lastAction: row.lastAction as ConnectionAction,
    currentValueId: row.currentValueId as Id<'ServiceConnectionValue'> | null,
    previousValueId: row.previousValueId as Id<'ServiceConnectionValue'> | null,
    confirmedValueId: row.confirmedValueId as Id<'ServiceConnectionValue'> | null,
    updatedAt: instantOf(row.updatedAt),
    updatedBy: row.updatedByAccountId as Id<'Account'>,
  };
}
