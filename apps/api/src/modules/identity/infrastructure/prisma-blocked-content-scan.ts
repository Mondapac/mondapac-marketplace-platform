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
 * "Scan existing content" source of `identity` (unified blocked words phase 6): the short name of
 * every customer account (`displayName`), which a review shows. A team member's own name is not
 * scanned (it is not checked on save either). Read only; pages by account id.
 */
export class PrismaCustomerNameScanSource implements BlockedContentScanSource {
  readonly kind = 'customer-name';
  readonly label = 'Buyer names';

  constructor(private readonly prisma: PrismaService) {}

  async scan(
    market: MarketContext,
    check: BlockedTextCheck,
    after: string | null,
    limit: number,
  ): Promise<BlockedContentScanPage> {
    const rows = await this.prisma.tx(market).identityAccount.findMany({
      where: {
        marketId: market.marketId,
        population: 'customer',
        displayName: { not: null },
        ...(after === null ? {} : { id: { gt: after } }),
      },
      orderBy: { id: 'asc' },
      take: limit,
      select: { id: true, displayName: true },
    });
    const hits: BlockedContentHit[] = [];
    for (const row of rows) {
      const categoryIds = row.displayName === null ? null : check(row.displayName);
      if (categoryIds !== null) {
        hits.push({ kind: this.kind, recordId: row.id, field: 'displayName', categoryIds });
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
export const prismaCustomerNameScanSourceProvider: FactoryProvider = {
  provide: Symbol('identity:blocked-content-scan'),
  inject: [PrismaService, BlockedContentScanSources],
  useFactory: (prisma: PrismaService, sources: BlockedContentScanSources): true => {
    sources.register(new PrismaCustomerNameScanSource(prisma));
    return true;
  },
};
