import { Temporal } from '@mondapac/shared-kernel';

/** When reviewers answer an application, in one Market (ADR-0071 decision 5). */
export interface ReviewAnswerRule {
  /** Within how many business days the seller gets an answer; an admin setting. */
  readonly days: number;
  /** The days of the week reviewers work, ISO numbers: 1 is Monday. */
  readonly weekdays: readonly number[];
  /** On a business day, an application sent at this time or later counts as sent the next day. */
  readonly cutOff: Temporal.PlainTime;
  /** The public holidays the Market knows, in any order. */
  readonly holidays: readonly Temporal.PlainDate[];
  /** The Market's own zone: the days and the cut-off are read on its clock. */
  readonly timezone: string;
}

/**
 * The end of the last business day on which an application submitted at `submittedAt` is answered
 * in time (ADR-0071 decision 5.2). The day of the submission does not count; after the cut-off of a
 * business day the next day is that day. The time is the last second of the day, so that it reads as
 * that day.
 *
 * Null when no time can be promised: a rule that makes no sense, or an answer that would fall after
 * the last holiday the Market knows, because a holiday nobody entered yet would count as a business day.
 */
export function reviewDueAt(
  submittedAt: Temporal.Instant,
  rule: ReviewAnswerRule,
): Temporal.Instant | null {
  const { days, weekdays, holidays, timezone } = rule;
  if (!Number.isInteger(days) || days < 1 || weekdays.length === 0 || holidays.length === 0) {
    return null;
  }
  const isHoliday = new Set(holidays.map((date) => date.toString()));
  const lastKnown = holidays.reduce((last, date) =>
    Temporal.PlainDate.compare(date, last) > 0 ? date : last,
  );

  const isBusinessDay = (date: Temporal.PlainDate) =>
    weekdays.includes(date.dayOfWeek) && !isHoliday.has(date.toString());

  const sent = submittedAt.toZonedDateTimeISO(timezone);
  let date = sent.toPlainDate();
  if (isBusinessDay(date) && Temporal.PlainTime.compare(sent.toPlainTime(), rule.cutOff) >= 0) {
    date = date.add({ days: 1 });
  }
  for (let left = days; left > 0;) {
    date = date.add({ days: 1 });
    if (Temporal.PlainDate.compare(date, lastKnown) > 0) return null;
    if (isBusinessDay(date)) left -= 1;
  }
  return date.add({ days: 1 }).toZonedDateTime(timezone).toInstant().subtract({ seconds: 1 });
}

/**
 * Whether the day the seller was told has passed without an answer. The seller is told a day in the
 * store's own zone, which may be ahead of or behind the Market's, so that whole day counts as in time.
 */
export function isAnswerLate(
  dueAt: Temporal.Instant,
  storeZone: string,
  now: Temporal.Instant,
): boolean {
  const dayAfter = dueAt.toZonedDateTimeISO(storeZone).toPlainDate().add({ days: 1 });
  return Temporal.Instant.compare(now, dayAfter.toZonedDateTime(storeZone).toInstant()) >= 0;
}
