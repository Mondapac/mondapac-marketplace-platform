import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type {
  BrandMergeNoticeState,
  BrandMergeRecord,
  BrandMergeRun,
  BrandMergeStore,
  DueBrandMergeNotice,
} from '../application/ports/brand-merge.store';
import type { BrandStatus } from '../domain/brand';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const toInstantOrNull = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

/** Products read, moved and recorded per statement. */
const PAGE_ROWS = 500;

type MergeRow = Prisma.CatalogBrandMergeGetPayload<object>;
type RunRow = Prisma.CatalogBrandMergeRunGetPayload<object>;

function mergeOf(row: MergeRow): BrandMergeRecord {
  return {
    id: row.id as Id<'BrandMerge'>,
    sourceBrandId: row.sourceBrandId as Id<'Brand'>,
    targetBrandId: row.targetBrandId as Id<'Brand'>,
    sourcePriorStatus: row.sourcePriorStatus as BrandStatus,
    proposal: row.proposal,
    sourceAliases: row.sourceAliases,
    nameAlias: row.nameAlias,
    resolvedCandidates: row.resolvedCandidates as Id<'Brand'>[],
    mergedBy: row.mergedBy as Id<'Account'>,
    mergedAt: toInstant(row.mergedAt),
    openRuns: row.openRuns,
    undoneAt: toInstantOrNull(row.undoneAt),
    undoneBy: row.undoneBy as Id<'Account'> | null,
    version: row.version,
  };
}

function runOf(row: RunRow): BrandMergeRun {
  return {
    id: row.id as Id<'BrandMergeRun'>,
    mergeId: row.mergeId as Id<'BrandMerge'>,
    mergedBy: row.mergedBy as Id<'Account'>,
    mergedAt: toInstant(row.mergedAt),
    undoUntil: toInstant(row.undoUntil),
    productsMoved: row.productsMoved,
    productsLinked: row.productsLinked,
    noticeState: row.noticeState as BrandMergeNoticeState,
    noticeDueAt: toInstantOrNull(row.noticeDueAt),
    undoneAt: toInstantOrNull(row.undoneAt),
    undoneBy: row.undoneBy as Id<'Account'> | null,
    productsBack: row.productsBack,
    productsKept: row.productsKept,
    version: row.version,
  };
}

/**
 * {@link BrandMergeStore} on `catalog.brand_merges` (shared, exempt from the market scope),
 * `brand_merge_runs` and `brand_merge_moves` (the unit's Market), and the `brand_id` of
 * `catalog.products`. Every statement runs through `PrismaService.tx(market)`, one at a time.
 */
export class PrismaBrandMergeStore implements BrandMergeStore {
  constructor(private readonly prisma: PrismaService) {}

  async openMergeOf(
    market: MarketContext,
    sourceBrandId: Id<'Brand'>,
  ): Promise<BrandMergeRecord | null> {
    const row = await this.prisma
      .tx(market)
      .catalogBrandMerge.findFirst({ where: { sourceBrandId, undoneAt: null } });
    return row === null ? null : mergeOf(row);
  }

  async byId(market: MarketContext, mergeId: Id<'BrandMerge'>): Promise<BrandMergeRecord | null> {
    const row = await this.prisma
      .tx(market)
      .catalogBrandMerge.findFirst({ where: { id: mergeId } });
    return row === null ? null : mergeOf(row);
  }

  async ofBrand(
    market: MarketContext,
    brandId: Id<'Brand'>,
    limit: number,
  ): Promise<readonly BrandMergeRecord[]> {
    const rows = await this.prisma.tx(market).catalogBrandMerge.findMany({
      where: { OR: [{ sourceBrandId: brandId }, { targetBrandId: brandId }] },
      orderBy: [{ mergedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(mergeOf);
  }

  async addMerge(market: MarketContext, merge: BrandMergeRecord): Promise<void> {
    await this.prisma.tx(market).catalogBrandMerge.create({
      data: {
        id: merge.id,
        sourceBrandId: merge.sourceBrandId,
        targetBrandId: merge.targetBrandId,
        sourcePriorStatus: merge.sourcePriorStatus,
        proposal: merge.proposal,
        sourceAliases: [...merge.sourceAliases],
        nameAlias: merge.nameAlias,
        resolvedCandidates: [...merge.resolvedCandidates],
        mergedBy: merge.mergedBy,
        mergedAt: toDate(merge.mergedAt),
        openRuns: merge.openRuns,
        undoneAt: merge.undoneAt === null ? null : toDate(merge.undoneAt),
        undoneBy: merge.undoneBy,
        version: merge.version,
      },
      select: { id: true },
    });
  }

  async saveMerge(
    market: MarketContext,
    merge: BrandMergeRecord,
    expectedVersion: number,
  ): Promise<void> {
    const { count } = await this.prisma.tx(market).catalogBrandMerge.updateMany({
      where: { id: merge.id, version: expectedVersion },
      data: {
        openRuns: merge.openRuns,
        undoneAt: merge.undoneAt === null ? null : toDate(merge.undoneAt),
        undoneBy: merge.undoneBy,
        version: merge.version,
      },
    });
    if (count !== 1) throw new StaleAggregateError('brand-merge', merge.id);
  }

  async runOf(market: MarketContext, mergeId: Id<'BrandMerge'>): Promise<BrandMergeRun | null> {
    const row = await this.prisma
      .tx(market)
      .catalogBrandMergeRun.findFirst({ where: { marketId: market.marketId, mergeId } });
    return row === null ? null : runOf(row);
  }

  async runsOf(
    market: MarketContext,
    mergeIds: readonly Id<'BrandMerge'>[],
  ): Promise<readonly BrandMergeRun[]> {
    if (mergeIds.length === 0) return [];
    const rows = await this.prisma.tx(market).catalogBrandMergeRun.findMany({
      where: { marketId: market.marketId, mergeId: { in: [...mergeIds] } },
    });
    return rows.map(runOf);
  }

  async addRun(market: MarketContext, run: BrandMergeRun): Promise<void> {
    await this.prisma.tx(market).catalogBrandMergeRun.create({
      data: {
        id: run.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        mergeId: run.mergeId,
        mergedBy: run.mergedBy,
        mergedAt: toDate(run.mergedAt),
        undoUntil: toDate(run.undoUntil),
        productsMoved: run.productsMoved,
        productsLinked: run.productsLinked,
        noticeState: run.noticeState,
        noticeDueAt: run.noticeDueAt === null ? null : toDate(run.noticeDueAt),
        undoneAt: run.undoneAt === null ? null : toDate(run.undoneAt),
        undoneBy: run.undoneBy,
        productsBack: run.productsBack,
        productsKept: run.productsKept,
        version: run.version,
      },
      select: { id: true },
    });
  }

  async saveRun(market: MarketContext, run: BrandMergeRun, expectedVersion: number): Promise<void> {
    const { count } = await this.prisma.tx(market).catalogBrandMergeRun.updateMany({
      where: { marketId: market.marketId, id: run.id, version: expectedVersion },
      data: {
        productsMoved: run.productsMoved,
        productsLinked: run.productsLinked,
        noticeState: run.noticeState,
        undoneAt: run.undoneAt === null ? null : toDate(run.undoneAt),
        undoneBy: run.undoneBy,
        productsBack: run.productsBack,
        productsKept: run.productsKept,
        version: run.version,
      },
    });
    if (count !== 1) throw new StaleAggregateError('brand-merge-run', run.id);
  }

  async moveProducts(
    market: MarketContext,
    input: {
      readonly runId: Id<'BrandMergeRun'>;
      readonly from: Id<'Brand'>;
      readonly to: Id<'Brand'>;
    },
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    let moved = 0;
    // Each page leaves `from`, so the next read starts again from the top until none is left.
    for (;;) {
      const page = await tx.catalogProduct.findMany({
        where: { marketId: market.marketId, brandId: input.from },
        orderBy: { id: 'asc' },
        take: PAGE_ROWS,
        select: { id: true, brandTextKey: true },
      });
      if (page.length === 0) break;
      await tx.catalogBrandMergeMove.createMany({
        data: page.map((row) => ({
          marketId: market.marketId,
          tenantId: market.tenantId,
          runId: input.runId,
          productId: row.id,
          brandTextKey: row.brandTextKey,
          linked: false,
        })),
        // A repeat merge in the same Market records a product moved before only once.
        skipDuplicates: true,
      });
      const { count } = await tx.catalogProduct.updateMany({
        where: {
          marketId: market.marketId,
          id: { in: page.map((row) => row.id) },
          brandId: input.from,
        },
        data: { brandId: input.to },
      });
      moved += count;
      if (page.length < PAGE_ROWS || count === 0) break;
    }
    return moved;
  }

  async recordLinked(
    market: MarketContext,
    runId: Id<'BrandMergeRun'>,
    productIds: readonly string[],
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    for (let start = 0; start < productIds.length; start += PAGE_ROWS) {
      const rows = await tx.catalogProduct.findMany({
        where: {
          marketId: market.marketId,
          id: { in: productIds.slice(start, start + PAGE_ROWS) },
        },
        select: { id: true, brandTextKey: true },
      });
      await tx.catalogBrandMergeMove.createMany({
        data: rows.map((row) => ({
          marketId: market.marketId,
          tenantId: market.tenantId,
          runId,
          productId: row.id,
          brandTextKey: row.brandTextKey,
          linked: true,
        })),
        skipDuplicates: true,
      });
    }
  }

  async returnProducts(
    market: MarketContext,
    input: {
      readonly runId: Id<'BrandMergeRun'>;
      readonly source: Id<'Brand'>;
      readonly target: Id<'Brand'>;
    },
  ): Promise<{ readonly back: number; readonly kept: number }> {
    const tx = this.prisma.tx(market);
    let back = 0;
    let total = 0;
    let after: string | null = null;
    for (;;) {
      const page: readonly {
        readonly productId: string;
        readonly brandTextKey: string | null;
        readonly linked: boolean;
      }[] = await tx.catalogBrandMergeMove.findMany({
        where: {
          marketId: market.marketId,
          runId: input.runId,
          ...(after === null ? {} : { productId: { gt: after } }),
        },
        orderBy: { productId: 'asc' },
        take: PAGE_ROWS,
        select: { productId: true, brandTextKey: true, linked: true },
      });
      if (page.length === 0) break;
      total += page.length;
      // One statement per (key, linked) group: a product goes back only while it still points at
      // the target with the key it had at the merge.
      const groups = new Map<string, { key: string | null; linked: boolean; ids: string[] }>();
      for (const move of page) {
        const name = `${move.linked ? 1 : 0}:${move.brandTextKey ?? ''}:${move.brandTextKey === null ? 0 : 1}`;
        const group = groups.get(name) ?? {
          key: move.brandTextKey,
          linked: move.linked,
          ids: [],
        };
        group.ids.push(move.productId);
        groups.set(name, group);
      }
      for (const group of groups.values()) {
        const { count } = await tx.catalogProduct.updateMany({
          where: {
            marketId: market.marketId,
            id: { in: group.ids },
            brandId: input.target,
            brandTextKey: group.key,
          },
          data: { brandId: group.linked ? null : input.source },
        });
        back += count;
      }
      if (page.length < PAGE_ROWS) break;
      after = page[page.length - 1]!.productId;
    }
    await tx.catalogBrandMergeMove.deleteMany({
      where: { marketId: market.marketId, runId: input.runId },
    });
    return { back, kept: total - back };
  }

  async returnable(
    market: MarketContext,
    input: { readonly runId: Id<'BrandMergeRun'>; readonly target: Id<'Brand'> },
  ): Promise<{ readonly back: number; readonly total: number }> {
    const tx = this.prisma.tx(market);
    let back = 0;
    let total = 0;
    let after: string | null = null;
    for (;;) {
      const page: readonly { readonly productId: string; readonly brandTextKey: string | null }[] =
        await tx.catalogBrandMergeMove.findMany({
          where: {
            marketId: market.marketId,
            runId: input.runId,
            ...(after === null ? {} : { productId: { gt: after } }),
          },
          orderBy: { productId: 'asc' },
          take: PAGE_ROWS,
          select: { productId: true, brandTextKey: true },
        });
      if (page.length === 0) break;
      total += page.length;
      const rows = await tx.catalogProduct.findMany({
        where: {
          marketId: market.marketId,
          id: { in: page.map((move) => move.productId) },
          brandId: input.target,
        },
        select: { id: true, brandTextKey: true },
      });
      const keys = new Map(rows.map((row) => [row.id, row.brandTextKey]));
      back += page.filter(
        (move) => keys.has(move.productId) && keys.get(move.productId) === move.brandTextKey,
      ).length;
      if (page.length < PAGE_ROWS) break;
      after = page[page.length - 1]!.productId;
    }
    return { back, total };
  }

  async reopenCandidates(market: MarketContext, brandIds: readonly Id<'Brand'>[]): Promise<number> {
    if (brandIds.length === 0) return 0;
    const { count } = await this.prisma.tx(market).catalogBrandMergeCandidate.updateMany({
      where: { brandId: { in: [...brandIds] }, status: 'resolved', resolution: 'merged' },
      data: { status: 'open', resolution: null, resolvedAt: null, resolvedBy: null },
    });
    return count;
  }

  async openCandidates(
    market: MarketContext,
    brandIds: readonly Id<'Brand'>[],
  ): Promise<readonly Id<'Brand'>[]> {
    if (brandIds.length === 0) return [];
    const rows = await this.prisma.tx(market).catalogBrandMergeCandidate.findMany({
      where: { brandId: { in: [...brandIds] }, status: 'open' },
      select: { brandId: true },
      orderBy: { brandId: 'asc' },
    });
    return rows.map((row) => row.brandId as Id<'Brand'>);
  }

  async openGroupOf(market: MarketContext, brandId: Id<'Brand'>): Promise<readonly Id<'Brand'>[]> {
    const tx = this.prisma.tx(market);
    const own = await tx.catalogBrandMergeCandidate.findFirst({
      where: { brandId, status: 'open' },
      select: { groupKey: true },
    });
    if (own === null) return [];
    const rows = await tx.catalogBrandMergeCandidate.findMany({
      where: { groupKey: own.groupKey, status: 'open' },
      select: { brandId: true },
      orderBy: { brandId: 'asc' },
    });
    return rows.map((row) => row.brandId as Id<'Brand'>);
  }

  async productStats(
    market: MarketContext,
    brandIds: readonly Id<'Brand'>[],
  ): Promise<{
    readonly byBrand: ReadonlyMap<string, { readonly products: number; readonly sellers: number }>;
    readonly sellers: number;
  }> {
    if (brandIds.length === 0) return { byBrand: new Map(), sellers: 0 };
    const rows = await this.prisma.tx(market).catalogProduct.groupBy({
      by: ['brandId', 'ownerSellerId'],
      where: { marketId: market.marketId, brandId: { in: [...brandIds] } },
      _count: { _all: true },
    });
    const byBrand = new Map<string, { products: number; sellers: number }>();
    for (const id of brandIds) {
      const mine = rows.filter((row) => row.brandId === id);
      byBrand.set(id, {
        products: mine.reduce((sum, row) => sum + row._count._all, 0),
        sellers: mine.filter((row) => row.ownerSellerId !== null).length,
      });
    }
    const sellers = new Set(
      rows.flatMap((row) => (row.ownerSellerId === null ? [] : [row.ownerSellerId])),
    ).size;
    return { byBrand, sellers };
  }

  async returnAliases(
    market: MarketContext,
    input: {
      readonly from: Id<'Brand'>;
      readonly to: Id<'Brand'>;
      readonly aliases: readonly string[];
    },
  ): Promise<number> {
    if (input.aliases.length === 0) return 0;
    const { count } = await this.prisma.tx(market).catalogBrandAlias.updateMany({
      where: { brandId: input.from, alias: { in: [...input.aliases] } },
      data: { brandId: input.to },
    });
    return count;
  }

  async dueNotices(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly DueBrandMergeNotice[]> {
    const tx = this.prisma.tx(market);
    const runs = await tx.catalogBrandMergeRun.findMany({
      where: {
        marketId: market.marketId,
        noticeState: 'pending',
        noticeDueAt: { lte: toDate(now) },
      },
      orderBy: [{ noticeDueAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true, version: true, mergeId: true },
    });
    if (runs.length === 0) return [];
    const merges = await tx.catalogBrandMerge.findMany({
      where: { id: { in: runs.map((run) => run.mergeId) } },
      select: { id: true, sourceBrandId: true },
    });
    const sources = new Map(merges.map((merge) => [merge.id, merge.sourceBrandId]));
    return runs.flatMap((run) => {
      const source = sources.get(run.mergeId);
      return source === undefined
        ? []
        : [
            {
              runId: run.id as Id<'BrandMergeRun'>,
              runVersion: run.version,
              sourceBrandId: source as Id<'Brand'>,
            },
          ];
    });
  }

  async markNoticeSent(
    market: MarketContext,
    runId: Id<'BrandMergeRun'>,
    expectedVersion: number,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).catalogBrandMergeRun.updateMany({
      where: {
        marketId: market.marketId,
        id: runId,
        version: expectedVersion,
        noticeState: 'pending',
      },
      data: { noticeState: 'sent', version: expectedVersion + 1 },
    });
    return count === 1;
  }

  async purgeMoves(market: MarketContext, now: Temporal.Instant, runs: number): Promise<number> {
    const tx = this.prisma.tx(market);
    const ended = await tx.catalogBrandMergeRun.findMany({
      where: {
        marketId: market.marketId,
        undoUntil: { lt: toDate(now) },
        moves: { some: {} },
      },
      orderBy: { undoUntil: 'asc' },
      take: runs,
      select: { id: true },
    });
    if (ended.length === 0) return 0;
    await tx.catalogBrandMergeMove.deleteMany({
      where: { marketId: market.marketId, runId: { in: ended.map((run) => run.id) } },
    });
    return ended.length;
  }
}
