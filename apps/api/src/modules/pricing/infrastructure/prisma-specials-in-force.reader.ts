import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SpecialsInForceReader } from '../application/ports/specials-in-force.reader';

/**
 * {@link SpecialsInForceReader} over `pricing.special_price_records` with its series and the series'
 * regular records (same module, `market_id` first). Answers ids only: no amount, no Cost.
 */
export class PrismaSpecialsInForceReader implements SpecialsInForceReader {
  constructor(private readonly prisma: PrismaService) {}

  async candidates(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
    offset = 0,
  ): Promise<readonly { readonly offerId: Id<'Offer'>; readonly variantId: Id<'Variant'> }[]> {
    const at = new Date(now.epochMilliseconds);
    const rows = await this.prisma.tx(market).pricingSpecialPriceRecord.findMany({
      where: inForceAt(market, at),
      orderBy: [{ effectiveFrom: 'desc' }, { id: 'asc' }],
      skip: offset,
      take: limit,
      select: { series: { select: { offerId: true, variantId: true } } },
    });
    return rows.map((row) => ({
      offerId: row.series.offerId as Id<'Offer'>,
      variantId: row.series.variantId as Id<'Variant'>,
    }));
  }

  async onSpecial(
    market: MarketContext,
    now: Temporal.Instant,
    after: string | null,
    limit: number,
  ): Promise<{ readonly offerIds: readonly Id<'Offer'>[]; readonly next: string | null }> {
    const at = new Date(now.epochMilliseconds);
    const rows = await this.prisma.tx(market).pricingSpecialPriceRecord.findMany({
      where: { ...inForceAt(market, at), ...(after === null ? {} : { id: { gt: after } }) },
      orderBy: { id: 'asc' },
      take: limit,
      select: {
        id: true,
        amountMinor: true,
        series: {
          select: {
            offerId: true,
            // The regular price in force (price-series `regularInForce`); its periods never overlap.
            regularRecords: {
              where: {
                marketId: market.marketId,
                status: { in: ['accepted', 'approved'] },
                effectiveFrom: { lte: at },
                OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
              },
              select: { amountMinor: true },
              take: 1,
            },
          },
        },
      },
    });
    const offerIds: Id<'Offer'>[] = [];
    for (const row of rows) {
      const regular = row.series.regularRecords[0];
      // Same currency by construction: every record is in its series' currency.
      if (regular !== undefined && row.amountMinor < regular.amountMinor) {
        offerIds.push(row.series.offerId as Id<'Offer'>);
      }
    }
    return {
      offerIds,
      next: rows.length < limit ? null : (rows[rows.length - 1]?.id ?? null),
    };
  }
}

/** The special records in force at an instant, on a series that is not retired. */
const inForceAt = (market: MarketContext, at: Date) => ({
  marketId: market.marketId,
  status: { in: ['accepted', 'approved', 'withdrawn'] },
  effectiveFrom: { lte: at },
  endsAt: { gt: at },
  OR: [{ withdrawnAt: null }, { withdrawnAt: { gt: at } }],
  series: { marketId: market.marketId, retiredAt: null },
});
