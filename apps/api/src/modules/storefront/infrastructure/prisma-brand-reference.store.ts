import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  BrandMergeRecord,
  BrandReferenceOwner,
  BrandReferencePlace,
  BrandReferenceStore,
} from '../application/ports/brand-reference.store';
import type { BrandMergeFact, TrackedBrandPlace } from '../domain/brand-references';

interface MergeRow {
  readonly runId: string;
  readonly sourceBrandId: string;
  readonly targetBrandId: string;
  readonly mergedAt: Date;
}

const toFact = (row: MergeRow): BrandMergeFact => ({
  runId: row.runId,
  sourceBrandId: row.sourceBrandId,
  targetBrandId: row.targetBrandId,
  at: row.mergedAt.getTime(),
});

/** {@link BrandReferenceStore} on PostgreSQL. */
export class PrismaBrandReferenceStore implements BrandReferenceStore {
  constructor(private readonly prisma: PrismaService) {}

  async findMerge(market: MarketContext, runId: string): Promise<BrandMergeRecord | null> {
    const row = await this.prisma.tx(market).storefrontBrandReferenceMerge.findFirst({
      where: { marketId: market.marketId, runId },
    });
    return row === null ? null : { ...toFact(row), undone: row.undoneAt !== null };
  }

  async openMerges(market: MarketContext): Promise<readonly BrandMergeFact[]> {
    const rows = await this.prisma.tx(market).storefrontBrandReferenceMerge.findMany({
      where: { marketId: market.marketId, undoneAt: null },
    });
    return rows.map(toFact);
  }

  async addMerge(
    market: MarketContext,
    merge: BrandMergeFact,
    undoneAt: Temporal.Instant | null,
  ): Promise<void> {
    await this.prisma.tx(market).storefrontBrandReferenceMerge.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        runId: merge.runId,
        sourceBrandId: merge.sourceBrandId,
        targetBrandId: merge.targetBrandId,
        mergedAt: new Date(merge.at),
        undoneAt: undoneAt === null ? null : new Date(undoneAt.epochMilliseconds),
      },
    });
  }

  async markUndone(market: MarketContext, runId: string, at: Temporal.Instant): Promise<void> {
    await this.prisma.tx(market).storefrontBrandReferenceMerge.updateMany({
      where: { marketId: market.marketId, runId, undoneAt: null },
      data: { undoneAt: new Date(at.epochMilliseconds) },
    });
  }

  async places(market: MarketContext): Promise<readonly BrandReferencePlace[]> {
    const rows = await this.prisma.tx(market).storefrontBrandReferencePlace.findMany({
      where: { marketId: market.marketId },
      orderBy: [{ owner: 'asc' }, { ownerId: 'asc' }, { version: 'asc' }, { slot: 'asc' }],
    });
    return rows.map((row) => ({
      owner: row.owner as BrandReferenceOwner,
      ownerId: row.ownerId,
      version: row.version,
      working: row.working,
      slot: row.slot,
      base: row.base,
      written: row.written,
    }));
  }

  async replacePlaces(
    market: MarketContext,
    owner: BrandReferenceOwner,
    ownerId: string,
    places: readonly TrackedBrandPlace[],
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    await tx.storefrontBrandReferencePlace.deleteMany({
      where: { marketId: market.marketId, owner, ownerId },
    });
    if (places.length === 0) return;
    await tx.storefrontBrandReferencePlace.createMany({
      data: places.map((place) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        owner,
        ownerId,
        version: place.version,
        working: place.working,
        slot: place.slot,
        base: [...place.base],
        written: [...place.written],
      })),
    });
  }
}
