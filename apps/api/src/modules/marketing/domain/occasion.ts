import { Temporal } from '@mondapac/shared-kernel';

// The occasion calendar (marketing plan section 6). An occasion is a ready template, from Market
// config or added by an admin (occasion-list.ts); its dates are never worked out by the system: an admin confirms them for each year, and
// until then the occasion is shown without dates.

/** A template, in the shape of Market config `marketing.occasions`. */
export interface Occasion {
  readonly key: string;
  readonly name: string;
  /** When it usually falls, in words; never a date the system would act on. */
  readonly when: string;
  readonly categories: readonly string[];
  readonly leadWeeks: number;
  /** The last day (`MM-DD`) it can still be on in any year; absent when it has none. */
  readonly overBy?: string | undefined;
  readonly suggestedText: string;
}

/** The dates an admin confirmed, as calendar days of the Market. */
export interface ConfirmedDates {
  readonly key: string;
  readonly year: number;
  readonly startsOn: Temporal.PlainDate;
  readonly endsOn: Temporal.PlainDate;
}

export interface CalendarOccasion {
  readonly occasion: Occasion;
  readonly year: number;
  /** Null: the dates of this year are not confirmed yet. */
  readonly dates: {
    readonly startsOn: Temporal.PlainDate;
    readonly endsOn: Temporal.PlainDate;
    /** The day the work on the campaign should start. */
    readonly prepareFrom: Temporal.PlainDate;
  } | null;
}

/** The longest an occasion may last. */
export const MAX_OCCASION_DAYS = 62;

/** A `YYYY-MM-DD` day, or null for anything else. */
export function plainDateOf(raw: unknown): Temporal.PlainDate | null {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  try {
    return Temporal.PlainDate.from(raw, { overflow: 'reject' });
  } catch {
    return null;
  }
}

/** The years whose occasions may touch the days `from` to `to`, preparation time included. */
export function occasionYears(
  occasions: readonly Occasion[],
  from: Temporal.PlainDate,
  to: Temporal.PlainDate,
): readonly number[] {
  const lead = Math.max(0, ...occasions.map((one) => one.leadWeeks));
  const last = to.add({ weeks: lead }).year;
  // An occasion belongs to the year it starts in and may end in the next one.
  const first = from.subtract({ days: MAX_OCCASION_DAYS }).year;
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

/**
 * Whether an occasion without dates is still worth asking for: not in a year that is over, nor
 * after its last possible day. One that can fall on any day of the year (Eid) is asked for until
 * the year is too short to prepare it.
 */
function stillAhead(
  { overBy, leadWeeks }: Occasion,
  year: number,
  today: Temporal.PlainDate,
): boolean {
  const last =
    overBy === undefined
      ? Temporal.PlainDate.from({ year, month: 12, day: 31 }).subtract({ weeks: leadWeeks })
      : Temporal.PlainDate.from(`${String(year)}-${overBy}`);
  return Temporal.PlainDate.compare(today, last) <= 0;
}

/**
 * The occasions of a calendar page: every confirmed one whose preparation or days touch the page,
 * and every one of the page's own years that still waits for its dates and can still be ahead.
 */
export function calendarOccasions(
  occasions: readonly Occasion[],
  confirmed: readonly ConfirmedDates[],
  from: Temporal.PlainDate,
  to: Temporal.PlainDate,
  today: Temporal.PlainDate,
): readonly CalendarOccasion[] {
  const dated: CalendarOccasion[] = [];
  const waiting: CalendarOccasion[] = [];
  for (const year of occasionYears(occasions, from, to)) {
    for (const occasion of occasions) {
      const dates = confirmed.find((one) => one.key === occasion.key && one.year === year);
      if (dates === undefined) {
        if (year >= from.year && stillAhead(occasion, year, today))
          waiting.push({ occasion, year, dates: null });
        continue;
      }
      const prepareFrom = dates.startsOn.subtract({ weeks: occasion.leadWeeks });
      const touches =
        Temporal.PlainDate.compare(prepareFrom, to) <= 0 &&
        Temporal.PlainDate.compare(dates.endsOn, from) >= 0;
      if (touches) {
        const { startsOn, endsOn } = dates;
        dated.push({ occasion, year, dates: { startsOn, endsOn, prepareFrom } });
      }
    }
  }
  dated.sort((a, b) =>
    a.dates === null || b.dates === null
      ? 0
      : Temporal.PlainDate.compare(a.dates.startsOn, b.dates.startsOn),
  );
  return [...dated, ...waiting];
}
