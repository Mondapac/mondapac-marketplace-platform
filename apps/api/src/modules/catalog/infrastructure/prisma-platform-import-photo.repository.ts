import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  PlatformImportPhotoRepository,
  StagedImportPhoto,
} from '../application/ports/platform-import-photo.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** {@link PlatformImportPhotoRepository} over Prisma (data design 3.29-2). */
export class PrismaPlatformImportPhotoRepository implements PlatformImportPhotoRepository {
  constructor(private readonly prisma: PrismaService) {}

  async staged(
    market: MarketContext,
    id: Id<'PlatformImport'>,
  ): Promise<readonly StagedImportPhoto[]> {
    const found = await this.prisma.tx(market).catalogPlatformImportPhoto.findMany({
      where: { marketId: market.marketId, jobId: id },
      orderBy: { nameKey: 'asc' },
      select: { nameKey: true, bytes: true },
    });
    return found;
  }

  async totals(
    market: MarketContext,
    id: Id<'PlatformImport'>,
  ): Promise<{ readonly count: number; readonly bytes: number }> {
    const sum = await this.prisma.tx(market).catalogPlatformImportPhoto.aggregate({
      where: { marketId: market.marketId, jobId: id },
      _count: { _all: true },
      _sum: { bytes: true },
    });
    return { count: sum._count._all, bytes: sum._sum.bytes ?? 0 };
  }

  async stage(
    market: MarketContext,
    photo: {
      readonly jobId: Id<'PlatformImport'>;
      readonly nameKey: string;
      readonly bytes: number;
      readonly stagedAt: Temporal.Instant;
    },
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).catalogPlatformImportPhoto.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          jobId: photo.jobId,
          nameKey: photo.nameKey,
          bytes: photo.bytes,
          stagedAt: toDate(photo.stagedAt),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async unstage(market: MarketContext, id: Id<'PlatformImport'>, nameKey: string): Promise<void> {
    await this.prisma.tx(market).catalogPlatformImportPhoto.deleteMany({
      where: { marketId: market.marketId, jobId: id, nameKey },
    });
  }

  async listedNames(market: MarketContext, id: Id<'PlatformImport'>): Promise<readonly string[]> {
    const rows = await this.prisma.tx(market).catalogPlatformImportRow.findMany({
      where: { marketId: market.marketId, jobId: id, checkState: 'ready' },
      orderBy: { rowNumber: 'asc' },
      select: { summary: true },
    });
    const seen = new Set<string>();
    for (const row of rows) {
      const images = (row.summary as { images?: unknown } | null)?.images;
      if (!Array.isArray(images)) continue;
      for (const name of images) if (typeof name === 'string') seen.add(name);
    }
    return [...seen];
  }
}
