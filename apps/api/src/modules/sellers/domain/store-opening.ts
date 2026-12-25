import { Temporal } from '@mondapac/shared-kernel';
import {
  STORE_SCHEDULE_WALK_DAYS,
  closedBetween,
  openSpans,
  type OpenSpan,
  type SpecialDay,
  type StoreSchedule,
  type StoreStatus,
  type WeeklyPeriod,
} from './store-schedule';

// What a buyer is told of a store's hours (ADR-0064): open or not, until when, and its hours. The
// same rules as `storeStateAt`, with a walk that stops at the first answer: the public read asks
// for several stores at once. Pure: the instant is an argument.

/** How far ahead a buyer sees the store's special days, in local days. */
export const PUBLIC_SPECIAL_DAYS_AHEAD = 28;

export interface StoreOpening {
  readonly zone: string;
  readonly status: StoreStatus;
  readonly openNow: boolean;
  /** Open now: when it closes. Null: closed, or no closing in the next two days. */
  readonly closesAt: Temporal.Instant | null;
  /** Closed now: the next opening, after a pause or closed days too. Null: open, or none in 60 days. */
  readonly opensAt: Temporal.Instant | null;
  /** The next planned change of any of this; null: none known. */
  readonly changesAt: Temporal.Instant | null;
  /** Busy now: the minutes an order takes longer; else null. */
  readonly extraMinutes: number | null;
  readonly week: readonly WeeklyPeriod[];
  /** From today, {@link PUBLIC_SPECIAL_DAYS_AHEAD} days ahead, by date. */
  readonly specialDays: readonly SpecialDay[];
  readonly closedDays: {
    readonly firstDate: Temporal.PlainDate;
    readonly lastDate: Temporal.PlainDate;
    /** The store's own words, once the closing has begun. */
    readonly message: string | null;
  } | null;
}

const before = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b) < 0;
const holds = (span: OpenSpan, at: Temporal.Instant) =>
  !before(at, span.start) && before(at, span.end);

/** The local days a walk covers, yesterday included: nearly every store answers in the first. */
const WALKS = [4, 10, STORE_SCHEDULE_WALK_DAYS + 1] as const;

function edgesAt(
  schedule: StoreSchedule,
  at: Temporal.Instant,
  yesterday: Temporal.PlainDate,
): Pick<StoreOpening, 'openNow' | 'closesAt' | 'opensAt'> {
  for (const days of WALKS) {
    const spans = openSpans(schedule, yesterday, days).filter((span) => before(at, span.end));
    const first = spans[0];
    if (first === undefined) continue;
    if (!holds(first, at)) return { openNow: false, closesAt: null, opensAt: first.start };
    // Spans that touch are one stretch: the store does not close between them.
    let closesAt = first.end;
    let i = 1;
    for (; i < spans.length && spans[i]!.start.equals(closesAt); i += 1) closesAt = spans[i]!.end;
    // Open to the edge of the walk: when it closes is not known.
    return { openNow: true, closesAt: i === spans.length ? null : closesAt, opensAt: null };
  }
  return { openNow: false, closesAt: null, opensAt: null };
}

export function storeOpeningAt(schedule: StoreSchedule, at: Temporal.Instant): StoreOpening {
  const { zone, closedDays, shortStatus } = schedule;
  const today = at.toZonedDateTimeISO(zone).toPlainDate();
  const edges = edgesAt(schedule, at, today.subtract({ days: 1 }));
  const closing = closedDays === null ? null : closedBetween(closedDays, zone);
  const short =
    shortStatus === null ? null : { start: shortStatus.startsAt, end: shortStatus.until };
  // The evening before a planned closing runs to its end: closed only once it is over.
  const status: StoreStatus =
    closing !== null && holds(closing, at) && !edges.openNow
      ? 'closed'
      : short !== null && holds(short, at)
        ? shortStatus!.kind
        : 'open';
  const changes = [
    edges.closesAt,
    edges.opensAt,
    closing?.start,
    closing?.end,
    short?.start,
    short?.end,
  ].filter((one): one is Temporal.Instant => one != null && before(at, one));
  const last = today.add({ days: PUBLIC_SPECIAL_DAYS_AHEAD });
  return {
    zone,
    status,
    ...edges,
    changesAt: changes.length === 0 ? null : changes.reduce((a, b) => (before(b, a) ? b : a)),
    extraMinutes:
      status === 'busy' && shortStatus?.kind === 'busy' ? shortStatus.extraMinutes : null,
    week: schedule.week,
    specialDays: schedule.specialDays
      .filter(
        ({ date }) =>
          Temporal.PlainDate.compare(date, today) >= 0 &&
          Temporal.PlainDate.compare(date, last) <= 0,
      )
      .sort((a, b) => Temporal.PlainDate.compare(a.date, b.date)),
    closedDays:
      closedDays === null || Temporal.PlainDate.compare(closedDays.lastDate, today) < 0
        ? null
        : {
            firstDate: closedDays.firstDate,
            lastDate: closedDays.lastDate,
            message: status === 'closed' ? closedDays.message : null,
          },
  };
}
