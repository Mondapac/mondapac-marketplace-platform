import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SliderCountRepository } from '../application/ports/slider-count.repository';
import {
  SLIDER_DEVICES,
  type SliderCountIncrement,
  type SliderDayRow,
  type SliderDevice,
  type SliderSlideDeviceRow,
} from '../domain/slider-count';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
/** A DATE column as Prisma takes it: midnight UTC of the calendar day. */
const toDay = (day: Temporal.PlainDate): Date =>
  new Date(Date.UTC(day.year, day.month - 1, day.day));
const isDevice = (value: string): value is SliderDevice =>
  (SLIDER_DEVICES as readonly string[]).includes(value);

/**
 * {@link SliderCountRepository} on `engagement.slider_counts`, scoped by `marketId` in every key and
 * `where`. A count is created by its first event of the day and changed only by adding. The reads
 * add up in the database (GROUP BY), so a long span loads one row per slide and screen class, not
 * one per day.
 */
export class PrismaSliderCountRepository implements SliderCountRepository {
  constructor(private readonly prisma: PrismaService) {}

  async increment(
    market: MarketContext,
    day: Temporal.PlainDate,
    device: SliderDevice,
    at: Temporal.Instant,
    increments: readonly SliderCountIncrement[],
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    for (const row of increments) {
      // One INSERT ... ON CONFLICT DO UPDATE per slide: the counters are added to in the database,
      // so two requests at once lose no count.
      await tx.engagementSliderCount.upsert({
        where: {
          marketId: market.marketId,
          marketId_sliderId_day_slideId_device: {
            marketId: market.marketId,
            sliderId: row.sliderId,
            day: toDay(day),
            slideId: row.slideId,
            device,
          },
        },
        create: {
          marketId: market.marketId,
          tenantId: market.tenantId,
          sliderId: row.sliderId,
          slideId: row.slideId,
          day: toDay(day),
          device,
          impressions: row.impressions,
          clicks: row.clicks,
          updatedAt: toDate(at),
        },
        update: {
          impressions: { increment: row.impressions },
          clicks: { increment: row.clicks },
          updatedAt: toDate(at),
        },
      });
    }
  }

  async bySlide(
    market: MarketContext,
    sliderIds: readonly Id<'StorefrontSlider'>[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
    limit: number,
  ): Promise<SliderSlideDeviceRow[]> {
    if (sliderIds.length === 0) return [];
    const rows = await this.prisma.tx(market).engagementSliderCount.groupBy({
      by: ['sliderId', 'slideId', 'device'],
      where: {
        marketId: market.marketId,
        sliderId: { in: [...sliderIds] },
        day: { gte: toDay(from), lte: toDay(to) },
      },
      _sum: { impressions: true, clicks: true },
      orderBy: [{ sliderId: 'asc' }, { slideId: 'asc' }, { device: 'asc' }],
      take: limit,
    });
    return rows.flatMap((row) =>
      isDevice(row.device)
        ? [
            {
              sliderId: row.sliderId,
              slideId: row.slideId,
              device: row.device,
              impressions: row._sum.impressions ?? 0,
              clicks: row._sum.clicks ?? 0,
            },
          ]
        : [],
    );
  }

  async byDay(
    market: MarketContext,
    sliderIds: readonly Id<'StorefrontSlider'>[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
    limit: number,
  ): Promise<SliderDayRow[]> {
    if (sliderIds.length === 0) return [];
    const rows = await this.prisma.tx(market).engagementSliderCount.groupBy({
      by: ['sliderId', 'day'],
      where: {
        marketId: market.marketId,
        sliderId: { in: [...sliderIds] },
        day: { gte: toDay(from), lte: toDay(to) },
      },
      _sum: { impressions: true, clicks: true },
      orderBy: [{ sliderId: 'asc' }, { day: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      sliderId: row.sliderId,
      day: Temporal.PlainDate.from(row.day.toISOString().slice(0, 10)),
      impressions: row._sum.impressions ?? 0,
      clicks: row._sum.clicks ?? 0,
    }));
  }

  async purgeBefore(market: MarketContext, day: Temporal.PlainDate): Promise<number> {
    const { count } = await this.prisma.tx(market).engagementSliderCount.deleteMany({
      where: { marketId: market.marketId, day: { lt: toDay(day) } },
    });
    return count;
  }
}
