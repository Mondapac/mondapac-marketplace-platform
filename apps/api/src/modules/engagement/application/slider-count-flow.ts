import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { blockCountDay, type BlockFieldProblem } from '../domain/block-count';
import {
  readSliderEvents,
  readSliderStatsQuery,
  SLIDER_COUNT_RETENTION,
  sliderIncrementsOf,
  sliderStatsOf,
  type SliderStats,
} from '../domain/slider-count';
import type { LiveSlideIds } from './ports/live-slides';
import type { SliderCountRepository } from './ports/slider-count.repository';

// Slider counts (slider PR 4.1). The storefront reports that a slide of a slider was seen or
// clicked; engagement adds one to that slide's count of the UTC day and the screen's width class.
// Nothing about the sender is read: not the session, a cookie, the address or the browser. An
// event is counted only when storefront says the slider is published and that slide is on and
// inside its dates now, so random ids make no rows; an event that is not counted is skipped
// without a sign.

export interface SliderCountDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sliderCounts: SliderCountRepository;
  /** The slides buyers may be shown now, from storefront's public contract. */
  readonly liveSlides: LiveSlideIds;
  readonly clock: Clock;
}

export type SliderCountFailure = {
  readonly code: 'validation.failed';
  readonly fields: readonly BlockFieldProblem[];
};

export interface RecordSliderEventsInput {
  /** The `device` of the request body, unchecked. */
  readonly device: unknown;
  /** The `events` of the request body, unchecked. */
  readonly events: unknown;
  /** `Sec-GPC: 1` on the request: nothing is counted. */
  readonly globalPrivacyControl: boolean;
}

/**
 * Counts the events of one request. The body is checked first (so a malformed body is a 400 with
 * or without Global Privacy Control); with Global Privacy Control nothing is read or counted.
 * Identical events count once. `recorded` is for the route's own log; never part of the answer.
 */
export async function recordSliderEvents(
  deps: SliderCountDependencies,
  context: CallContext,
  input: RecordSliderEventsInput,
): Promise<Result<{ readonly recorded: boolean }, SliderCountFailure>> {
  const read = readSliderEvents(input?.device, input?.events);
  if (!read.ok) return err({ code: 'validation.failed', fields: read.fields });
  if (input.globalPrivacyControl) return ok({ recorded: false });

  // One storefront read for every slider of the request (at most 6).
  const live = await deps.liveSlides.of(context, [
    ...new Set(read.events.map((event) => event.sliderId)),
  ]);
  const counted = read.events.filter(
    (event) => live.get(event.sliderId)?.has(event.slideId) === true,
  );
  if (counted.length === 0) return ok({ recorded: false });

  const now = deps.clock.now();
  const increments = sliderIncrementsOf(counted);
  return deps.unitOfWork.run<{ readonly recorded: boolean }, SliderCountFailure>(
    context.market,
    async () => {
      await deps.sliderCounts.increment(
        context.market,
        blockCountDay(now),
        read.device,
        now,
        increments,
      );
      return ok({ recorded: true });
    },
  );
}

/** Deletes, for one Market, the daily counts older than 13 months. Safe to run twice. */
export async function purgeExpiredSliderCounts(
  deps: Pick<SliderCountDependencies, 'unitOfWork' | 'sliderCounts' | 'clock'>,
  context: CallContext,
): Promise<Result<{ readonly sliderCounts: number }, never>> {
  const edge = blockCountDay(deps.clock.now()).subtract(SLIDER_COUNT_RETENTION);
  return deps.unitOfWork.run(context.market, async () =>
    ok({ sliderCounts: await deps.sliderCounts.purgeBefore(context.market, edge) }),
  );
}

/**
 * The most rows one stats read loads of each kind: 100 sliders over 92 days is 9,200 day rows; a
 * slider holds at most 30 slides, so 100 sliders on two device classes are 6,000 slide rows, more
 * only when slides were replaced within the span.
 */
export const MAX_SLIDER_STATS_ROWS = 10_000;

export interface SliderStatsView {
  readonly from: Temporal.PlainDate;
  readonly to: Temporal.PlainDate;
  /** True when the span holds more rows than one read loads; the numbers are then partial. */
  readonly truncated: boolean;
  /** One entry per asked slider, in the order asked; zeros when it has no count. */
  readonly sliders: readonly SliderStats[];
}

/**
 * An admin reads how often the slides of up to 100 sliders were seen and clicked, per slide,
 * device class and UTC day, in the caller's Market (rule: `storefront.slide.read`, the key that
 * opens CMS > Sliders). Aggregate numbers only. A slider with no counts, or of another Market,
 * answers zeros: the read does not say whether the slider exists.
 */
export async function viewSliderStats(
  deps: Pick<SliderCountDependencies, 'unitOfWork' | 'sliderCounts'>,
  context: CallContext,
  input: { readonly query: Readonly<Record<string, unknown>> },
): Promise<Result<SliderStatsView, SliderCountFailure>> {
  const read = readSliderStatsQuery(input?.query ?? {});
  if (!read.ok) return err({ code: 'validation.failed', fields: read.fields });
  const { sliderIds, from, to } = read.query;
  return deps.unitOfWork.run(
    context.market,
    async () => {
      const limit = MAX_SLIDER_STATS_ROWS + 1;
      const slides = await deps.sliderCounts.bySlide(context.market, sliderIds, from, to, limit);
      const days = await deps.sliderCounts.byDay(context.market, sliderIds, from, to, limit);
      const truncated =
        slides.length > MAX_SLIDER_STATS_ROWS || days.length > MAX_SLIDER_STATS_ROWS;
      return ok({
        from,
        to,
        truncated,
        sliders: sliderStatsOf(
          sliderIds,
          slides.slice(0, MAX_SLIDER_STATS_ROWS),
          days.slice(0, MAX_SLIDER_STATS_ROWS),
        ),
      });
    },
    { readOnly: true },
  );
}
