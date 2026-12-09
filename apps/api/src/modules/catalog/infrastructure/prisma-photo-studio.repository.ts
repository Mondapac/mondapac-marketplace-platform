import type { Temporal } from '@mondapac/shared-kernel';
import { type Id, type MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  PhotoStudioRepository,
  StoredMaster,
  StudioJobRequest,
  StudioSettings,
} from '../application/ports/photo-studio.repository';

/** The photo studio's tables: settings, masters and the job queue. */
export class PrismaPhotoStudioRepository implements PhotoStudioRepository {
  constructor(private readonly prisma: PrismaService) {}

  async currentSettings(market: MarketContext): Promise<StudioSettings | null> {
    const row = await this.prisma.tx(market).catalogPhotoStudioSettings.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
    });
    return row === null
      ? null
      : {
          version: row.version,
          enabled: row.enabled,
          backgroundHex: row.backgroundHex,
          fillPercent: row.fillPercent,
          shadowStrength: row.shadowStrength,
          retouchStrength: row.retouchStrength,
        };
  }

  async addMaster(
    market: MarketContext,
    imageId: Id<'ProductImage'>,
    productId: Id<'Product'>,
    master: StoredMaster,
    createdAt: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).catalogProductImageMaster.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        imageId,
        productId,
        objectKey: master.objectKey,
        sha256: Uint8Array.from(master.sha256),
        byteSize: master.byteSize,
        pixelWidth: master.width,
        pixelHeight: master.height,
        createdAt: new Date(createdAt.epochMilliseconds),
      },
      select: { imageId: true },
    });
  }

  async enqueue(market: MarketContext, job: StudioJobRequest): Promise<boolean> {
    const { count } = await this.prisma.tx(market).catalogPhotoStudioJob.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: job.id,
          imageId: job.imageId,
          productId: job.productId,
          settingsVersion: job.settingsVersion,
          engineVersion: job.engineVersion,
          status: 'queued',
          priority: job.priority,
          attempts: 0,
          steps: [],
          createdAt: new Date(job.createdAt.epochMilliseconds),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }
}
