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
 * "Scan existing content" source of `catalog` (unified blocked words phase 6): the Offer
 * descriptions (`description.<locale>`) of every Offer that is not deleted. Read only; pages by
 * Offer id.
 */
export class PrismaOfferDescriptionScanSource implements BlockedContentScanSource {
  readonly kind = 'offer-description';
  readonly label = 'Offer descriptions';

  constructor(private readonly prisma: PrismaService) {}

  async scan(
    market: MarketContext,
    check: BlockedTextCheck,
    after: string | null,
    limit: number,
  ): Promise<BlockedContentScanPage> {
    const rows = await this.prisma.tx(market).catalogOffer.findMany({
      where: {
        marketId: market.marketId,
        status: { not: 'deleted' },
        ...(after === null ? {} : { id: { gt: after } }),
      },
      orderBy: { id: 'asc' },
      take: limit,
      select: { id: true, sellerId: true, description: true },
    });
    const hits: BlockedContentHit[] = [];
    for (const row of rows) {
      const texts = row.description;
      if (typeof texts !== 'object' || texts === null || Array.isArray(texts)) continue;
      for (const [locale, text] of Object.entries(texts)) {
        const categoryIds = typeof text === 'string' && text !== '' ? check(text) : null;
        if (categoryIds !== null) {
          hits.push({
            kind: this.kind,
            recordId: row.id,
            sellerId: row.sellerId,
            field: `description.${locale}`,
            categoryIds,
          });
        }
      }
    }
    return {
      scanned: rows.length,
      hits,
      next: rows.length < limit ? null : rows[rows.length - 1]!.id,
    };
  }
}

/** Registers the source with the platform's scan registry when the module is built. */
export const prismaOfferDescriptionScanSourceProvider: FactoryProvider = {
  provide: Symbol('catalog:blocked-content-scan'),
  inject: [PrismaService, BlockedContentScanSources],
  useFactory: (prisma: PrismaService, sources: BlockedContentScanSources): true => {
    sources.register(new PrismaOfferDescriptionScanSource(prisma));
    return true;
  },
};
