import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  OfferChecklistTick,
  OfferReviewChecklistStore,
} from '../application/ports/offer-review-checklist.store';

/**
 * {@link OfferReviewChecklistStore} over Prisma, in the caller's unit, every statement scoped by
 * `market_id`. The first-Offer question reads one row through the Offers' seller index; ticks are
 * insert-only (`skipDuplicates` keeps a tick already stored).
 */
export class PrismaOfferReviewChecklistStore implements OfferReviewChecklistStore {
  constructor(private readonly prisma: PrismaService) {}

  async sellerHasPublishedOffer(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    exceptOfferId: Id<'Offer'>,
  ): Promise<boolean> {
    const row = await this.prisma.tx(market).catalogOffer.findFirst({
      where: {
        marketId: market.marketId,
        sellerId,
        id: { not: exceptOfferId },
        status: { not: 'deleted' },
        firstPublishedAt: { not: null },
      },
      select: { id: true },
    });
    return row !== null;
  }

  async recordTicks(
    market: MarketContext,
    input: Parameters<OfferReviewChecklistStore['recordTicks']>[1],
  ): Promise<void> {
    if (input.ticks.length === 0) return;
    const tickedAt = new Date(input.at.epochMilliseconds);
    await this.prisma.tx(market).catalogOfferChecklistTick.createMany({
      data: input.ticks.map((tick) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        offerId: input.offerId,
        sellerId: input.sellerId,
        itemId: tick.itemId,
        activityId: tick.activityId,
        tickedByAccountId: input.by,
        tickedAt,
      })),
      skipDuplicates: true,
    });
  }

  async ticksOf(
    market: MarketContext,
    offerId: Id<'Offer'>,
  ): Promise<readonly OfferChecklistTick[]> {
    const rows = await this.prisma.tx(market).catalogOfferChecklistTick.findMany({
      where: { marketId: market.marketId, offerId },
      select: { itemId: true, activityId: true, tickedByAccountId: true, tickedAt: true },
    });
    return rows.map((row) => ({
      itemId: row.itemId as Id<'ActivityChecklistItem'>,
      activityId: row.activityId as Id<'BusinessActivity'>,
      tickedBy: row.tickedByAccountId as Id<'Account'>,
      tickedAt: Temporal.Instant.fromEpochMilliseconds(row.tickedAt.getTime()),
    }));
  }
}
