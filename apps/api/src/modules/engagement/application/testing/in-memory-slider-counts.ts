import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { Temporal as T } from '@mondapac/shared-kernel';
import type {
  SliderCountIncrement,
  SliderDayRow,
  SliderDevice,
  SliderSlideDeviceRow,
} from '../../domain/slider-count';
import type { LiveSlideIds } from '../ports/live-slides';
import type { SliderCountRepository } from '../ports/slider-count.repository';

/** One stored slider count, as the primary key keeps it. */
export interface InMemorySliderCount {
  readonly marketId: string;
  readonly sliderId: string;
  readonly slideId: string;
  readonly day: string;
  readonly device: SliderDevice;
  impressions: number;
  clicks: number;
  updatedAt: Temporal.Instant;
}

/** The slider counts per (Market, slider, day, slide, device), as the primary key keeps them. */
export class InMemorySliderCounts implements SliderCountRepository {
  readonly rows = new Map<string, InMemorySliderCount>();
  /** The `slider|slide` keys of each `increment` call, in the order given. */
  readonly calls: string[][] = [];

  increment(
    market: MarketContext,
    day: Temporal.PlainDate,
    device: SliderDevice,
    at: Temporal.Instant,
    increments: readonly SliderCountIncrement[],
  ) {
    this.calls.push(increments.map((row) => `${row.sliderId}|${row.slideId}`));
    for (const row of increments) {
      const key = [market.marketId, row.sliderId, day.toString(), row.slideId, device].join('|');
      const current = this.rows.get(key) ?? {
        marketId: market.marketId,
        sliderId: row.sliderId,
        slideId: row.slideId,
        day: day.toString(),
        device,
        impressions: 0,
        clicks: 0,
        updatedAt: at,
      };
      current.impressions += row.impressions;
      current.clicks += row.clicks;
      current.updatedAt = at;
      this.rows.set(key, current);
    }
    return Promise.resolve();
  }

  #inSpan(
    market: MarketContext,
    sliderIds: readonly Id<'StorefrontSlider'>[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ) {
    const asked = new Set<string>(sliderIds);
    return [...this.rows.values()].filter(
      (row) =>
        row.marketId === market.marketId &&
        asked.has(row.sliderId) &&
        row.day >= from.toString() &&
        row.day <= to.toString(),
    );
  }

  bySlide(
    market: MarketContext,
    sliderIds: readonly Id<'StorefrontSlider'>[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
    limit: number,
  ): Promise<SliderSlideDeviceRow[]> {
    const sums = new Map<string, SliderSlideDeviceRow>();
    for (const row of this.#inSpan(market, sliderIds, from, to)) {
      const key = `${row.sliderId}|${row.slideId}|${row.device}`;
      const sum = sums.get(key);
      sums.set(key, {
        sliderId: row.sliderId,
        slideId: row.slideId,
        device: row.device,
        impressions: (sum?.impressions ?? 0) + row.impressions,
        clicks: (sum?.clicks ?? 0) + row.clicks,
      });
    }
    return Promise.resolve(
      [...sums.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, limit)
        .map(([, row]) => row),
    );
  }

  byDay(
    market: MarketContext,
    sliderIds: readonly Id<'StorefrontSlider'>[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
    limit: number,
  ): Promise<SliderDayRow[]> {
    const sums = new Map<
      string,
      { sliderId: string; day: string; impressions: number; clicks: number }
    >();
    for (const row of this.#inSpan(market, sliderIds, from, to)) {
      const key = `${row.sliderId}|${row.day}`;
      const sum = sums.get(key) ?? {
        sliderId: row.sliderId,
        day: row.day,
        impressions: 0,
        clicks: 0,
      };
      sum.impressions += row.impressions;
      sum.clicks += row.clicks;
      sums.set(key, sum);
    }
    return Promise.resolve(
      [...sums.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, limit)
        .map(([, row]) => ({ ...row, day: T.PlainDate.from(row.day) })),
    );
  }

  purgeBefore(market: MarketContext, day: Temporal.PlainDate) {
    let removed = 0;
    for (const [key, row] of this.rows) {
      if (row.marketId === market.marketId && row.day < day.toString()) {
        this.rows.delete(key);
        removed += 1;
      }
    }
    return Promise.resolve(removed);
  }
}

/** Storefront's live slides per Market and slider, set by the test. */
export class FakeLiveSlides implements LiveSlideIds {
  readonly live = new Map<string, Map<string, Set<string>>>();
  /** Every list of slider ids asked about, in order. */
  readonly asked: (readonly string[])[] = [];

  serve(marketId: string, sliderId: string, slideIds: readonly string[]) {
    const market = this.live.get(marketId) ?? new Map<string, Set<string>>();
    market.set(sliderId, new Set(slideIds));
    this.live.set(marketId, market);
  }

  of(context: CallContext, sliderIds: readonly string[]) {
    this.asked.push(sliderIds);
    const market = this.live.get(context.market.marketId) ?? new Map<string, Set<string>>();
    return Promise.resolve(
      new Map(
        sliderIds.flatMap((id) => {
          const slides = market.get(id);
          return slides === undefined ? [] : [[id, slides] as const];
        }),
      ) as ReadonlyMap<string, ReadonlySet<string>>,
    );
  }
}
