import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  AdminStoreNameRow,
  AdminStoreNamesReader,
} from '../application/ports/admin-store-names.reader';

const MAX_IDS = 100;

/**
 * {@link AdminStoreNamesReader} on `sellers.seller_files`: the approved `public_store_name` (set
 * exactly while the approved pointer is set, CHECK) and the draft's clear `store_name`, in one
 * statement per batch.
 */
export class PrismaAdminStoreNamesReader implements AdminStoreNamesReader {
  constructor(private readonly prisma: PrismaService) {}

  async storeNames(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, AdminStoreNameRow>> {
    if (sellerIds.length === 0) return new Map();
    if (sellerIds.length > MAX_IDS) throw new RangeError('adminStoreNames: at most 100 ids');
    const rows = await this.prisma.tx(market).sellersSellerFile.findMany({
      where: { marketId: market.marketId, sellerId: { in: [...sellerIds] } },
      select: { sellerId: true, approvedRevisionId: true, publicStoreName: true, storeName: true },
    });
    const names = new Map<Id<'Seller'>, AdminStoreNameRow>();
    for (const row of rows) {
      names.set(row.sellerId as Id<'Seller'>, {
        approved: row.approvedRevisionId === null ? null : row.publicStoreName,
        file: row.storeName,
      });
    }
    return names;
  }
}
