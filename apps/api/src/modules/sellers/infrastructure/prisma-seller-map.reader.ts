import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SellerMapReader, SellerMapRevision } from '../application/ports/seller-map.reader';

const COLUMNS = {
  sellerId: true,
  status: true,
  operatingPostcode: true,
  createdAt: true,
} as const;

/** {@link SellerMapReader} on `business_file_revisions`, `seller_files` and `seller_business_activities`. */
export class PrismaSellerMapReader implements SellerMapReader {
  constructor(private readonly prisma: PrismaService) {}

  async revisions(market: MarketContext, postcode?: string): Promise<readonly SellerMapRevision[]> {
    const place = {
      marketId: market.marketId,
      ...(postcode === undefined ? {} : { operatingPostcode: postcode }),
    };
    const table = this.prisma.tx(market).sellersBusinessFileRevision;
    // Two statements, each on its own partial index (one approved and one pending per seller).
    const approved = await table.findMany({
      where: { ...place, status: 'approved' },
      select: COLUMNS,
    });
    const pending = await table.findMany({
      where: { ...place, status: 'pending', kind: 'onboarding' },
      select: COLUMNS,
    });
    return [...approved, ...pending].map((row) => ({
      sellerId: row.sellerId as Id<'Seller'>,
      status: row.status as SellerMapRevision['status'],
      operatingPostcode: row.operatingPostcode,
      submittedAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
    }));
  }

  async sellersInActivity(
    market: MarketContext,
    activityId: Id<'BusinessActivity'>,
  ): Promise<ReadonlySet<Id<'Seller'>>> {
    const rows = await this.prisma.tx(market).sellersSellerBusinessActivity.findMany({
      where: { marketId: market.marketId, activityId },
      select: { sellerId: true },
    });
    return new Set(rows.map(({ sellerId }) => sellerId as Id<'Seller'>));
  }

  async names(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): ReturnType<SellerMapReader['names']> {
    if (sellerIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).sellersSellerFile.findMany({
      where: { marketId: market.marketId, sellerId: { in: [...sellerIds] } },
      select: {
        sellerId: true,
        approvedRevisionId: true,
        publicStoreName: true,
        storeName: true,
        businessActivities: { where: { isMain: true }, select: { activityId: true } },
      },
    });
    return new Map(
      rows.map((row) => [
        row.sellerId as Id<'Seller'>,
        {
          storeName: row.approvedRevisionId === null ? row.storeName : row.publicStoreName,
          mainActivityId: (row.businessActivities[0]?.activityId ??
            null) as Id<'BusinessActivity'> | null,
        },
      ]),
    );
  }
}
