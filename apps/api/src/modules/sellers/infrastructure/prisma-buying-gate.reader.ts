import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { BuyingGateReader } from '../application/ports/buying-gate';
import type { BuyingGateFacts } from '../domain/buying-gate';
import { standingsInForce } from './prisma-tax-registration.store';

const MAX_IDS = 100;

/** {@link BuyingGateReader} on the approved revision, the period in force and its standing. */
export class PrismaBuyingGateReader implements BuyingGateReader {
  constructor(private readonly prisma: PrismaService) {}

  async factsAt(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    at: Temporal.Instant,
  ): Promise<ReadonlyMap<Id<'Seller'>, BuyingGateFacts>> {
    if (sellerIds.length > MAX_IDS) throw new RangeError('factsAt: at most 100 ids');
    if (sellerIds.length === 0) return new Map();
    const tx = this.prisma.tx(market);
    const files = await tx.sellersSellerFile.findMany({
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        approvedRevisionId: { not: null },
      },
      select: { sellerId: true, approvedRevision: { select: { identifierIndex: true } } },
    });
    return standingsInForce(tx, market, files, at);
  }
}
