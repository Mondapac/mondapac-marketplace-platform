import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SellerListEraser } from '../contracts/seller-list-eraser';

/** {@link SellerListEraser} on `lists.saved_filters` and `lists.column_preferences`. */
export class PrismaSellerListEraser implements SellerListEraser {
  constructor(private readonly prisma: PrismaService) {}

  async eraseSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    accountIds: readonly Id<'Account'>[],
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    const where = {
      marketId,
      OR: [{ sellerId }, { sellerId: null, ownerAccountId: { in: [...accountIds] } }],
    };
    const filters = await tx.listsSavedFilter.deleteMany({ where });
    const columns = await tx.listsColumnPreference.deleteMany({ where });
    return filters.count + columns.count;
  }
}
