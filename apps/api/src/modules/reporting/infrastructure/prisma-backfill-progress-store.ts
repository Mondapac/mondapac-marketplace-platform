import type { MarketContext } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  BackfillHistory,
  BackfillKind,
  BackfillProgress,
  BackfillProgressStore,
  BackfillStep,
  OwnBackfillKind,
} from '../application/ports/backfill-progress-store';
import { SALES_BACKFILL_KINDS } from '../application/report-facts-sync';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface ProgressRow {
  readonly kind: string;
  readonly until: Date;
  readonly after: string | null;
  readonly pages: number;
  readonly failedFacts: number;
  readonly finishedAt: Date | null;
}

const toProgress = <K extends BackfillKind>(
  row: ProgressRow,
  kinds: readonly K[],
): BackfillProgress<K> => {
  const kind = kinds.find((known) => known === row.kind);
  if (kind === undefined) throw new Error(`reporting.backfill_progress: unknown kind ${row.kind}`);
  return {
    kind,
    until: toInstant(row.until),
    after: row.after,
    pages: row.pages,
    failedFacts: row.failedFacts,
    finishedAt: row.finishedAt === null ? null : toInstant(row.finishedAt),
  };
};

/**
 * {@link BackfillProgressStore} on `reporting.backfill_progress`, through `PrismaService.tx(market)`
 * with `marketId` in every `where`. The application role may update only the cursor columns.
 */
export class PrismaBackfillProgressStore implements BackfillProgressStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly now: () => Temporal.Instant,
  ) {}

  async startAll(
    market: MarketContext,
    until: Temporal.Instant,
  ): Promise<readonly BackfillProgress[]> {
    const client = this.prisma.tx(market);
    const read = async () =>
      (
        await client.reportingBackfillProgress.findMany({
          // The sales kinds (and the delivery pass) only: the ledger backfill has its own row and window end.
          where: { marketId: market.marketId, kind: { in: [...SALES_BACKFILL_KINDS] } },
        })
      )
        .map((row) => toProgress(row, SALES_BACKFILL_KINDS))
        .sort(
          (a, b) => SALES_BACKFILL_KINDS.indexOf(a.kind) - SALES_BACKFILL_KINDS.indexOf(b.kind),
        );
    const stored = await read();
    if (stored.length === SALES_BACKFILL_KINDS.length) return stored;
    const now = toDate(this.now());
    // `ON CONFLICT DO NOTHING`: a concurrent or earlier start keeps its own `until`.
    await client.reportingBackfillProgress.createMany({
      data: SALES_BACKFILL_KINDS.map((kind) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        kind,
        until: toDate(until),
        after: null,
        pages: 0,
        failedFacts: 0,
        startedAt: now,
        updatedAt: now,
        finishedAt: null,
      })),
      skipDuplicates: true,
    });
    const started = await read();
    if (started.length !== SALES_BACKFILL_KINDS.length) {
      throw new Error('reporting.backfill_progress: rows not written');
    }
    return started;
  }

  async startOwn<K extends OwnBackfillKind>(
    market: MarketContext,
    kind: K,
    until: Temporal.Instant,
  ): Promise<BackfillProgress<K>> {
    const client = this.prisma.tx(market);
    const where = { marketId: market.marketId, kind };
    const stored = await client.reportingBackfillProgress.findFirst({ where });
    if (stored !== null) return toProgress(stored, [kind]);
    const now = toDate(this.now());
    // `ON CONFLICT DO NOTHING`: a concurrent start keeps its own `until`.
    await client.reportingBackfillProgress.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          kind,
          until: toDate(until),
          after: null,
          pages: 0,
          failedFacts: 0,
          startedAt: now,
          updatedAt: now,
          finishedAt: null,
        },
      ],
      skipDuplicates: true,
    });
    const started = await client.reportingBackfillProgress.findFirst({ where });
    if (started === null) throw new Error('reporting.backfill_progress: row not written');
    return toProgress(started, [kind]);
  }

  async finishedOf(
    market: MarketContext,
    kinds: readonly BackfillKind[],
  ): Promise<readonly BackfillKind[]> {
    const rows = await this.prisma.tx(market).reportingBackfillProgress.findMany({
      where: { marketId: market.marketId, kind: { in: [...kinds] }, finishedAt: { not: null } },
    });
    return rows.map((row) => toProgress(row, kinds).kind);
  }

  async historyOf(market: MarketContext, kinds: readonly BackfillKind[]): Promise<BackfillHistory> {
    const rows = await this.prisma.tx(market).reportingBackfillProgress.findMany({
      where: { marketId: market.marketId, kind: { in: [...kinds] } },
      select: { failedFacts: true, finishedAt: true },
    });
    if (rows.some(({ failedFacts }) => failedFacts > 0)) return 'failed';
    const finished = rows.filter(({ finishedAt }) => finishedAt !== null).length;
    return finished === new Set(kinds).size ? 'complete' : 'running';
  }

  async advance<K extends BackfillKind>(
    market: MarketContext,
    from: BackfillProgress<K>,
    to: BackfillStep,
  ): Promise<BackfillProgress<K> | null> {
    const client = this.prisma.tx(market);
    const now = toDate(this.now());
    const moved = await client.reportingBackfillProgress.updateMany({
      where: {
        marketId: market.marketId,
        kind: from.kind,
        after: from.after,
        pages: from.pages,
        finishedAt: null,
      },
      data: {
        after: to.after,
        pages: to.pages,
        failedFacts: to.failedFacts,
        updatedAt: now,
        finishedAt: to.finished ? now : null,
      },
    });
    if (moved.count !== 1) return null;
    return {
      kind: from.kind,
      until: from.until,
      after: to.after,
      pages: to.pages,
      failedFacts: to.failedFacts,
      finishedAt: to.finished ? toInstant(now) : null,
    };
  }
}
