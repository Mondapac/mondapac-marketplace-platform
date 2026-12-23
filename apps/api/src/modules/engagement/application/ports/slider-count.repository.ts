import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  SliderCountIncrement,
  SliderDayRow,
  SliderDevice,
  SliderSlideDeviceRow,
} from '../../domain/slider-count';

/**
 * `engagement.slider_counts`: the daily seen and click counts of the slides of the sliders, per
 * device class, in the caller's Market. Aggregate numbers only; runs inside the caller's unit of
 * work.
 */
export interface SliderCountRepository {
  /**
   * Adds each increment to the row of its slider, slide and the device class on `day`, creating
   * the row on the first event of the day. The increments are applied in the order given.
   */
  increment(
    market: MarketContext,
    day: Temporal.PlainDate,
    device: SliderDevice,
    at: Temporal.Instant,
    increments: readonly SliderCountIncrement[],
  ): Promise<void>;

  /**
   * The Market's sums per slider, slide and device class from `from` to `to` (UTC days, both
   * included), at most `limit` of them. Read-only.
   */
  bySlide(
    market: MarketContext,
    sliderIds: readonly Id<'StorefrontSlider'>[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
    limit: number,
  ): Promise<SliderSlideDeviceRow[]>;

  /**
   * The Market's sums per slider and UTC day from `from` to `to` (both included), at most `limit`
   * of them. Read-only.
   */
  byDay(
    market: MarketContext,
    sliderIds: readonly Id<'StorefrontSlider'>[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
    limit: number,
  ): Promise<SliderDayRow[]>;

  /** Deletes the Market's rows of days before `day`; answers how many went. */
  purgeBefore(market: MarketContext, day: Temporal.PlainDate): Promise<number>;
}

export const SLIDER_COUNT_REPOSITORY = Symbol('SLIDER_COUNT_REPOSITORY');
