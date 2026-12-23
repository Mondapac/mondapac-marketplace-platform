import { Temporal } from '@mondapac/shared-kernel';
import { recurrenceSlotAt } from './showcase-recurrence';
import {
  slideEndOf,
  slideStartOf,
  weeklyRuleOf,
  weeklyStarts,
  type SliderDocument,
  type SliderSlide,
} from './sliders';

// When the slides of a slider are on the site by their own times (slider design v5, section 8,
// "Schedule", PR 3.1): for the next days of the Schedule page and the list's "Next change". Only
// time is read here: a switch that is off leaves a slide out, but a link or an offer is the status
// rule's business (`slideStatuses`), so a slide that follows an offer has no times of its own. Pure.

/** The days the Schedule page shows (design sample 10: 30 days ahead). */
export const SCHEDULE_DAYS = 30;

/** A stretch of time, `start` up to `end` (not included). */
export interface TimeSpan {
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

const max = (a: Temporal.Instant, b: Temporal.Instant) =>
  Temporal.Instant.compare(a, b) >= 0 ? a : b;
const min = (a: Temporal.Instant, b: Temporal.Instant) =>
  Temporal.Instant.compare(a, b) <= 0 ? a : b;
const before = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b) < 0;

/** Sorted, touching or overlapping spans joined into one. */
function joined(spans: readonly TimeSpan[]): TimeSpan[] {
  const sorted = [...spans].sort((a, b) => Temporal.Instant.compare(a.start, b.start));
  const out: TimeSpan[] = [];
  for (const span of sorted) {
    const last = out.at(-1);
    if (last !== undefined && !before(last.end, span.start)) {
      out[out.length - 1] = { start: last.start, end: max(last.end, span.end) };
    } else out.push(span);
  }
  return out;
}

/** Where the slide's hours end when they start at `start` (`to` before `from`: the next day). */
function slotEnd(slide: SliderSlide, start: Temporal.Instant, zone: string): Temporal.Instant {
  const rule = weeklyRuleOf(slide)!;
  // The slot that runs at its own first minute ends where the shared rule says.
  return recurrenceSlotAt(rule, start, zone).endsAt ?? start.add({ minutes: 1 });
}

/**
 * When a slide is on the site by its times within `[from, to)`: always, its dates, or its weekly
 * hours inside its window. Empty for an offer slide (its offer decides) and for no zone with a
 * weekly slide (its hours cannot be told).
 */
export function slideSpans(
  slide: SliderSlide,
  from: Temporal.Instant,
  to: Temporal.Instant,
  zone: string | null,
): TimeSpan[] {
  if (slide.when.kind === 'offer') return [];
  const start = max(from, slideStartOf(slide) ?? from);
  const end = min(to, slideEndOf(slide) ?? to);
  if (!before(start, end)) return [];
  if (slide.when.kind !== 'weekly') return [{ start, end }];
  if (zone === null) return [];
  // A slot that started before `start` and still runs: from the day before.
  const slots = weeklyStarts(slide, start.subtract({ hours: 48 }), end, zone).map((at) => ({
    start: max(at, start),
    end: min(slotEnd(slide, at, zone), end),
  }));
  return joined(slots.filter((span) => before(span.start, span.end)));
}

export interface SlideSchedule {
  readonly slideId: string;
  /** The slide is switched off: it is never on, whatever its times. */
  readonly off: boolean;
  /** It follows an offer: its offer, not a time, decides. */
  readonly followsOffer: boolean;
  readonly fallback: boolean;
  readonly spans: readonly TimeSpan[];
}

export interface SliderSchedule {
  readonly slides: readonly SlideSchedule[];
  /**
   * Stretches within the days in which no slide but the fallback is on by its times; an offer
   * slide counts as not on (it may be). The fallback, when there is one, shows then.
   */
  readonly gaps: readonly TimeSpan[];
}

/** The slider's slides by time within `[from, to)`, and where it has nothing to show. */
export function sliderSchedule(
  document: SliderDocument,
  off: ReadonlySet<string>,
  from: Temporal.Instant,
  to: Temporal.Instant,
  zone: string | null,
): SliderSchedule {
  const slides = document.slides.map((slide) => {
    const switchedOff = off.has(slide.id);
    return {
      slideId: slide.id,
      off: switchedOff,
      followsOffer: slide.when.kind === 'offer',
      fallback: slide.id === document.fallbackSlideId,
      spans: switchedOff ? [] : slideSpans(slide, from, to, zone),
    };
  });
  const covered = joined(slides.filter((slide) => !slide.fallback).flatMap((slide) => slide.spans));
  const gaps: TimeSpan[] = [];
  let cursor = from;
  for (const span of covered) {
    if (before(cursor, span.start)) gaps.push({ start: cursor, end: span.start });
    cursor = max(cursor, span.end);
  }
  if (before(cursor, to)) gaps.push({ start: cursor, end: to });
  return { slides, gaps };
}

/** The next moment one or more slides start or end by their times after `now`, within the days. */
export interface NextChange {
  readonly at: Temporal.Instant;
  readonly starts: number;
  readonly ends: number;
}

/**
 * The first time after `now` at which a slide that is not the fallback starts or ends by its own
 * times, within `[now, until)`; null for none. An end at `until` itself is the edge of the look,
 * not a change.
 */
export function nextChange(
  schedule: SliderSchedule,
  now: Temporal.Instant,
  until: Temporal.Instant,
): NextChange | null {
  const moments: { readonly at: Temporal.Instant; readonly kind: 'starts' | 'ends' }[] = [];
  for (const slide of schedule.slides) {
    if (slide.fallback) continue;
    for (const span of slide.spans) {
      if (before(now, span.start)) moments.push({ at: span.start, kind: 'starts' });
      if (before(now, span.end) && before(span.end, until)) {
        moments.push({ at: span.end, kind: 'ends' });
      }
    }
  }
  if (moments.length === 0) return null;
  const first = moments.reduce((a, b) => (before(b.at, a.at) ? b : a)).at;
  const at = moments.filter((moment) => Temporal.Instant.compare(moment.at, first) === 0);
  return {
    at: first,
    starts: at.filter((moment) => moment.kind === 'starts').length,
    ends: at.filter((moment) => moment.kind === 'ends').length,
  };
}
