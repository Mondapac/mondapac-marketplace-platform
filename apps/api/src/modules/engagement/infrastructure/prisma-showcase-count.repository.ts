import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ShowcaseCountRepository } from '../application/ports/showcase-count.repository';
import type { ShowcaseCountIncrement, ShowcaseCountRow } from '../domain/showcase-count';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
/** A DATE column as Prisma takes it: midnight UTC of the calendar day. */
const toDay = (day: Temporal.PlainDate): Date =>
  new Date(Date.UTC(day.year, day.month - 1, day.day));

/**
 * {@link ShowcaseCountRepository} on `engagement.showcase_counts`, scoped by `marketId` in every
 * key and `where`. A count is created by its first event of the day and changed only by adding.
 */
export class PrismaShowcaseCountRepository implements ShowcaseCountRepository {
  constructor(private readonly prisma: PrismaService) {}

  async increment(
    market: MarketContext,
    day: Temporal.PlainDate,
    at: Temporal.Instant,
    increments: readonly ShowcaseCountIncrement[],
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    for (const row of increments) {
      // One INSERT ... ON CONFLICT DO UPDATE per showcase: the counters are added to in the
      // database, so two requests at once lose no count.
      await tx.engagementShowcaseCount.upsert({
        where: {
          marketId: market.marketId,
          marketId_showcaseId_day: {
            marketId: market.marketId,
            showcaseId: row.showcaseId,
            day: toDay(day),
          },
        },
        create: {
          marketId: market.marketId,
          tenantId: market.tenantId,
          showcaseId: row.showcaseId,
          day: toDay(day),
          impressions: row.impressions,
          clicks: row.clicks,
          cartAdds: row.cartAdds,
          fallbackImpressions: row.fallbackImpressions,
          updatedAt: toDate(at),
        },
        update: {
          impressions: { increment: row.impressions },
          clicks: { increment: row.clicks },
          cartAdds: { increment: row.cartAdds },
          fallbackImpressions: { increment: row.fallbackImpressions },
          updatedAt: toDate(at),
        },
      });
    }
  }

  async daily(
    market: MarketContext,
    showcaseIds: readonly Id<'StorefrontShowcase'>[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
    limit: number,
  ): Promise<ShowcaseCountRow[]> {
    if (showcaseIds.length === 0) return [];
    const rows = await this.prisma.tx(market).engagementShowcaseCount.findMany({
      where: {
        marketId: market.marketId,
        showcaseId: { in: [...showcaseIds] },
        day: { gte: toDay(from), lte: toDay(to) },
      },
      select: {
        showcaseId: true,
        day: true,
        impressions: true,
        clicks: true,
        cartAdds: true,
        fallbackImpressions: true,
      },
      orderBy: [{ showcaseId: 'asc' }, { day: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      showcaseId: row.showcaseId,
      day: Temporal.PlainDate.from(row.day.toISOString().slice(0, 10)),
      impressions: row.impressions,
      clicks: row.clicks,
      cartAdds: row.cartAdds,
      fallbackImpressions: row.fallbackImpressions,
    }));
  }

  async purgeBefore(market: MarketContext, day: Temporal.PlainDate): Promise<number> {
    const { count } = await this.prisma.tx(market).engagementShowcaseCount.deleteMany({
      where: { marketId: market.marketId, day: { lt: toDay(day) } },
    });
    return count;
  }
}
