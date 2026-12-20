import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  AreaCodeChange,
  SellerAreaStamp,
  SellerAreaStamps,
  UnfilledPostcode,
} from '../application/ports/seller-area-stamps';
import type { Sealed } from '../domain/sealed';

/** {@link SellerAreaStamps} on `sellers.seller_files`, every statement in the caller's unit. */
export class PrismaSellerAreaStamps implements SellerAreaStamps {
  constructor(private readonly prisma: PrismaService) {}

  async unfilled(
    market: MarketContext,
    after: Id<'Seller'> | null,
    limit: number,
  ): Promise<readonly UnfilledPostcode[]> {
    const rows = await this.prisma.tx(market).sellersSellerFile.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        operatingPostcode: null,
        addressCiphertext: { not: null },
        ...(after === null ? {} : { sellerId: { gt: after } }),
      },
      select: { sellerId: true, addressCiphertext: true },
      orderBy: { sellerId: 'asc' },
      take: limit,
    });
    return rows.flatMap((row) =>
      row.addressCiphertext === null
        ? []
        : [
            {
              sellerId: row.sellerId as Id<'Seller'>,
              address: row.addressCiphertext as Sealed<'address'>,
            },
          ],
    );
  }

  async fill(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    write: {
      readonly address: Sealed<'address'>;
      readonly operatingPostcode: string;
      readonly serviceAreaCode: string | null;
    },
  ): Promise<{ readonly written: boolean; readonly codeBefore: string | null }> {
    const tx = this.prisma.tx(market);
    const where = {
      marketId: market.marketId,
      tenantId: market.tenantId,
      sellerId,
      addressCiphertext: write.address,
      operatingPostcode: null,
    };
    const before = await tx.sellersSellerFile.findFirst({
      where,
      select: { serviceAreaCode: true },
    });
    if (before === null) return { written: false, codeBefore: null };
    const { count } = await tx.sellersSellerFile.updateMany({
      where,
      data: { operatingPostcode: write.operatingPostcode, serviceAreaCode: write.serviceAreaCode },
    });
    return { written: count === 1, codeBefore: before.serviceAreaCode };
  }

  async stampsOf(market: MarketContext): Promise<readonly SellerAreaStamp[]> {
    const rows = await this.prisma.tx(market).sellersSellerFile.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        OR: [{ operatingPostcode: { not: null } }, { serviceAreaCode: { not: null } }],
      },
      select: { sellerId: true, operatingPostcode: true, serviceAreaCode: true, storeName: true },
      orderBy: { sellerId: 'asc' },
    });
    return rows.map((row) => ({
      sellerId: row.sellerId as Id<'Seller'>,
      operatingPostcode: row.operatingPostcode,
      serviceAreaCode: row.serviceAreaCode,
      storeName: row.storeName,
    }));
  }

  async restamp(market: MarketContext, changes: readonly AreaCodeChange[]): Promise<number> {
    const tx = this.prisma.tx(market);
    let changed = 0;
    const ordered = [...changes].sort((a, b) =>
      a.sellerId < b.sellerId ? -1 : a.sellerId > b.sellerId ? 1 : 0,
    );
    for (const change of ordered) {
      const { count } = await tx.sellersSellerFile.updateMany({
        where: {
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerId: change.sellerId,
          serviceAreaCode: change.from,
        },
        data: { serviceAreaCode: change.to },
      });
      changed += count;
    }
    return changed;
  }
}
