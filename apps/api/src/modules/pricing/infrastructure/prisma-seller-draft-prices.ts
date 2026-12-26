import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SellerDraftPrices } from '../application/ports/seller-draft-prices';
import { assertSerializableUnit } from '../application/serializable-unit';
import type { SellerPriceDraftWork } from '../contracts/pricing-seller-drafts.facade';

/** {@link SellerDraftPrices} on `pricing.price_series` and its records, scoped by `market_id`. */
export class PrismaSellerDraftPrices implements SellerDraftPrices {
  constructor(private readonly prisma: PrismaService) {}

  async workOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerPriceDraftWork>> {
    if (sellerIds.length === 0) return new Map();
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, sellerId: { in: [...sellerIds] } };
    const series = await tx.pricingPriceSeries.findMany({
      where,
      select: {
        sellerId: true,
        createdAt: true,
        regularRecords: {
          select: { submittedAt: true },
          orderBy: { submittedAt: 'desc' },
          take: 1,
        },
        specialRecords: { select: { id: true }, take: 1 },
      },
    });
    const costs = await tx.pricingCostSeries.groupBy({ by: ['sellerId'], where });
    const work = new Map<Id<'Seller'>, SellerPriceDraftWork>();
    for (const row of series) {
      const sellerId = row.sellerId as Id<'Seller'>;
      const known = work.get(sellerId);
      const last = Math.max(
        row.createdAt.getTime(),
        row.regularRecords[0]?.submittedAt.getTime() ?? 0,
        known?.lastWorkAt?.epochMilliseconds ?? 0,
      );
      work.set(sellerId, {
        lastWorkAt: Temporal.Instant.fromEpochMilliseconds(last),
        beyondDraft: known?.beyondDraft === true || row.specialRecords.length > 0,
      });
    }
    for (const row of costs) {
      const sellerId = row.sellerId as Id<'Seller'>;
      work.set(sellerId, {
        lastWorkAt: work.get(sellerId)?.lastWorkAt ?? null,
        beyondDraft: true,
      });
    }
    return work;
  }

  async purge(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    mark: { readonly at: Temporal.Instant; readonly causeEventId: string },
  ): Promise<number> {
    assertSerializableUnit('SellerDraftPrices.purge');
    const tx = this.prisma.tx(market);
    const own = { marketId: market.marketId, sellerId };
    await tx.pricingPurgedSeller.createMany({
      data: [
        {
          ...own,
          tenantId: market.tenantId,
          purgedAt: new Date(mark.at.epochMilliseconds),
          causeEventId: mark.causeEventId,
        },
      ],
      skipDuplicates: true,
    });
    await tx.pricingFirstPriceCheck.deleteMany({ where: own });
    // One statement: a record is the anchor of a later one of its series, and both go together.
    await tx.pricingRegularPriceRecord.deleteMany({
      where: { marketId: market.marketId, series: { is: { sellerId } } },
    });
    const { count } = await tx.pricingPriceSeries.deleteMany({ where: own });
    return count;
  }
}
