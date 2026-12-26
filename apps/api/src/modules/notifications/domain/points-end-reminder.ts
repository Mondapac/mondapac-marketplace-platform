import type { Temporal } from '@mondapac/shared-kernel';

// When a buyer is reminded that unused points end (marketing PR 6.7): about 30 days before, and again
// in the last week. A buyer whose first mail never left gets only the second.

/** The two reminders, by how many days before the last day they are sent. */
export type ReminderDays = 30 | 7;

/** Whole days of the Market from today to the last day with the points: 0 on it, below 0 after it. */
const daysLeft = (endsAt: Temporal.Instant, timeZone: string, now: Temporal.Instant): number =>
  now
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .until(endsAt.toZonedDateTimeISO(timeZone).toPlainDate()).days - 1;

/** The reminder that belongs to today; null: too early, or over. */
export function reminderFor(
  endsAt: Temporal.Instant,
  timeZone: string,
  now: Temporal.Instant,
): ReminderDays | null {
  const left = daysLeft(endsAt, timeZone, now);
  if (left < 0 || left > 30) return null;
  return left <= 7 ? 7 : 30;
}

/** When the attempt after this one may start: 1, 2, 4, 8, 16 and then every 24 hours later. */
export const nextReminderTry = (attempt: number, now: Temporal.Instant): Temporal.Instant =>
  now.add({ hours: Math.min(2 ** Math.min(attempt - 1, 5), 24) });
