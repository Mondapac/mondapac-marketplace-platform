import type { FactoryProvider } from '@nestjs/common';
import type { MarketContext } from '@mondapac/shared-kernel';
import {
  BlockedContentScanSources,
  type BlockedContentHit,
  type BlockedContentScanPage,
  type BlockedContentScanSource,
  type BlockedTextCheck,
} from '../../../platform/content-filter/blocked-content-scan';
import { PrismaService } from '../../../platform/persistence/prisma.service';

/**
 * "Scan existing content" source of `sellers` (unified blocked words phase 6): the clear store
 * name of every seller file, the draft's (`storeName`) and the approved public one
 * (`publicStoreName`). The business name and the About text are sealed under the seller's key and
 * are not read here (future item). Read only; pages by seller id.
 */
export class PrismaStoreNameScanSource implements BlockedContentScanSource {
  readonly kind = 'store-name';
  readonly label = 'Store names';

  constructor(private readonly prisma: PrismaService) {}

  async scan(
    market: MarketContext,
    check: BlockedTextCheck,
    after: string | null,
    limit: number,
  ): Promise<BlockedContentScanPage> {
    const rows = await this.prisma.tx(market).sellersSellerFile.findMany({
      where: { marketId: market.marketId, ...(after === null ? {} : { sellerId: { gt: after } }) },
      orderBy: { sellerId: 'asc' },
      take: limit,
      select: { sellerId: true, storeName: true, publicStoreName: true },
    });
    const hits: BlockedContentHit[] = [];
    for (const row of rows) {
      for (const [field, text] of [
        ['storeName', row.storeName],
        ['publicStoreName', row.publicStoreName],
      ] as const) {
        const categoryIds = text === null || text === '' ? null : check(text);
        if (categoryIds !== null) {
          hits.push({
            kind: this.kind,
            recordId: row.sellerId,
            sellerId: row.sellerId,
            field,
            categoryIds,
          });
        }
      }
    }
    return {
      scanned: rows.length,
      hits,
      next: rows.length < limit ? null : rows[rows.length - 1]!.sellerId,
    };
  }
}

/** Registers the source with the platform's scan registry when the module is built. */
export const prismaStoreNameScanSourceProvider: FactoryProvider = {
  provide: Symbol('sellers:blocked-content-scan'),
  inject: [PrismaService, BlockedContentScanSources],
  useFactory: (prisma: PrismaService, sources: BlockedContentScanSources): true => {
    sources.register(new PrismaStoreNameScanSource(prisma));
    return true;
  },
};
