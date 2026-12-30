import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  MonthEndOutcome,
  MonthEndStore,
  TakenMonthEnd,
} from '../application/ports/month-end-store';
import type { MonthEndMonth } from '../domain/month-end';
import type { MonthEndFigures, MonthEndLine } from '../domain/month-end-figures';
import type {
  MonthEndFailure,
  MonthEndPackage,
  MonthEndRequest,
  MonthEndState,
} from '../domain/month-end-package';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeInstant = (date: Date | null) => (date === null ? null : toInstant(date));
const firstDay = (month: MonthEndMonth): Date => new Date(`${month}-01T00:00:00Z`);

interface StoredFigures extends Pick<MonthEndFigures, 'parts' | 'incomplete'> {
  /** JSON has no integer of this size: as text. */
  readonly lines: readonly (Omit<MonthEndLine, 'value'> & { readonly value: string | null })[];
}

const storedFigures = ({ lines, parts, incomplete }: MonthEndFigures) => ({
  lines: lines.map((line) => ({ ...line, value: line.value?.toString() ?? null })),
  parts: { ...parts },
  incomplete,
});

function figuresOf(stored: unknown, digest: string | null): MonthEndFigures | null {
  if (stored === null || digest === null) return null;
  // Written by this file only, and the table's guard lets nobody change it.
  const { lines, parts, incomplete } = stored as StoredFigures;
  return {
    lines: lines.map((line) => ({
      ...line,
      value: line.value === null ? null : BigInt(line.value),
    })),
    parts,
    incomplete,
    digest,
  };
}

interface Row {
  readonly id: string;
  readonly month: Date;
  readonly state: string;
  readonly requestedBy: string | null;
  readonly requestedAt: Date;
  readonly finishedAt: Date | null;
  readonly failure: string | null;
  readonly version: number | null;
  readonly objectKey: string | null;
  readonly bytes: number | null;
  readonly sha256: string | null;
  readonly digest: string | null;
  readonly figures: unknown;
  readonly purgedAt: Date | null;
}

const requestOf = (
  row: Pick<Row, 'id' | 'month' | 'requestedBy' | 'requestedAt'>,
): MonthEndRequest => ({
  id: row.id as Id<'MonthEndPackage'>,
  month: row.month.toISOString().slice(0, 7) as MonthEndMonth,
  requestedBy: row.requestedBy as Id<'Account'> | null,
  requestedAt: toInstant(row.requestedAt),
});

const toPackage = (row: Row): MonthEndPackage => ({
  ...requestOf(row),
  // The CHECKs hold both to their closed lists.
  state: row.state as MonthEndState,
  failure: row.failure as MonthEndFailure | null,
  finishedAt: maybeInstant(row.finishedAt),
  version: row.version,
  file:
    row.objectKey === null || row.bytes === null || row.sha256 === null
      ? null
      : { objectKey: row.objectKey, bytes: row.bytes, sha256: row.sha256 },
  figures: figuresOf(row.figures, row.digest),
  purgedAt: maybeInstant(row.purgedAt),
});

/** {@link MonthEndStore} on `reporting.month_end_packages`. */
export class PrismaMonthEndStore implements MonthEndStore {
  constructor(private readonly prisma: PrismaService) {}

  private table(market: MarketContext) {
    return this.prisma.tx(market).reportingMonthEndPackage;
  }

  async request(market: MarketContext, { id, month, requestedBy, requestedAt }: MonthEndRequest) {
    const { marketId, tenantId } = market;
    const waiting = { marketId, month: firstDay(month), state: 'waiting' };
    // The partial unique index refuses a second one; the insert then does nothing.
    const { count } = await this.table(market).createMany({
      data: [{ ...waiting, id, tenantId, requestedBy, requestedAt: toDate(requestedAt) }],
      skipDuplicates: true,
    });
    if (count === 1) return { id, created: true };
    const known = await this.table(market).findFirst({ where: waiting, select: { id: true } });
    // It may have ended since: the caller asked while it was being built, and is told so.
    return { id: (known?.id ?? id) as Id<'MonthEndPackage'>, created: false };
  }

  async ofMonths(market: MarketContext, from: MonthEndMonth, to: MonthEndMonth) {
    const rows = await this.table(market).findMany({
      where: { marketId: market.marketId, month: { gte: firstDay(from), lte: firstDay(to) } },
      orderBy: [{ month: 'asc' }, { requestedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toPackage);
  }

  async version(market: MarketContext, month: MonthEndMonth, version: number) {
    const row = await this.table(market).findFirst({
      where: { marketId: market.marketId, month: firstDay(month), version },
    });
    return row === null ? null : toPackage(row);
  }

  async take(market: MarketContext, now: Temporal.Instant, staleBefore: Temporal.Instant) {
    const free = {
      marketId: market.marketId,
      state: 'waiting',
      OR: [{ takenAt: null }, { takenAt: { lt: toDate(staleBefore) } }],
    };
    const next = await this.table(market).findFirst({
      where: free,
      select: { id: true, month: true, requestedBy: true, requestedAt: true, takes: true },
      orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
    });
    if (next === null) return null;
    const { count } = await this.table(market).updateMany({
      where: { ...free, id: next.id, takes: next.takes },
      data: { takenAt: toDate(now), takes: next.takes + 1 },
    });
    return count === 0 ? null : { ...requestOf(next), takes: next.takes + 1 };
  }

  async finish(
    market: MarketContext,
    { id, takes }: TakenMonthEnd,
    outcome: MonthEndOutcome,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.table(market).updateMany({
      where: { marketId: market.marketId, id, state: 'waiting', takes },
      data: {
        state: outcome.state,
        finishedAt: toDate(at),
        ...(outcome.state === 'failed' ? { failure: outcome.failure } : {}),
        ...(outcome.state === 'ready'
          ? {
              ...{ version: outcome.version, digest: outcome.figures.digest },
              ...outcome.file,
              figures: storedFigures(outcome.figures),
            }
          : {}),
      },
    });
    return count === 1;
  }

  async filesBefore(market: MarketContext, edge: Temporal.Instant, limit: number) {
    const rows = await this.table(market).findMany({
      where: {
        marketId: market.marketId,
        state: 'ready',
        purgedAt: null,
        finishedAt: { lt: toDate(edge) },
      },
      select: { id: true, objectKey: true },
      orderBy: [{ finishedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.flatMap(({ id, objectKey }) =>
      objectKey === null ? [] : [{ id: id as Id<'MonthEndPackage'>, objectKey }],
    );
  }

  async markPurged(market: MarketContext, id: Id<'MonthEndPackage'>, at: Temporal.Instant) {
    await this.table(market).updateMany({
      where: { marketId: market.marketId, id, state: 'ready', purgedAt: null },
      data: { purgedAt: toDate(at) },
    });
  }

  async unknownKeys(market: MarketContext, keys: readonly string[]) {
    const rows = await this.table(market).findMany({
      where: { marketId: market.marketId, objectKey: { in: [...keys] } },
      select: { objectKey: true },
    });
    const known = new Set(rows.map(({ objectKey }) => objectKey));
    return keys.filter((key) => !known.has(key));
  }
}
