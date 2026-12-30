import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { OwedToSellersReader } from '../application/ports/owed-to-sellers.reader';
import type { SellerBooks } from '../domain/owed-to-sellers';

/** {@link OwedToSellersReader} on the named statement `commission-payouts.owed-to-sellers`. */
export class PrismaOwedToSellersReader implements OwedToSellersReader {
  constructor(private readonly prisma: PrismaService) {}

  async books(market: MarketContext, currency: string, now: Temporal.Instant) {
    const rows = await this.prisma.namedQuery(market, 'commission-payouts.owed-to-sellers', {
      currency,
      now: now.toString(),
    });
    return rows.map(({ nextSlotAt, sellerId: _sellerId, ...row }): SellerBooks => ({
      ...row,
      nextSlotAt: Temporal.Instant.fromEpochMilliseconds(nextSlotAt.getTime()),
    }));
  }
}
