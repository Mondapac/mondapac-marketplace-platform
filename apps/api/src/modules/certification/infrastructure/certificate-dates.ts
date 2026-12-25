import { Temporal } from '@mondapac/shared-kernel';

/** A `date` column: the calendar day as written, with no zone. */
export const toDay = (date: Temporal.PlainDate | null): Date | null =>
  date === null ? null : new Date(`${date.toString()}T00:00:00.000Z`);
export const fromDay = (date: Date | null): Temporal.PlainDate | null =>
  date === null
    ? null
    : Temporal.PlainDate.from({
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
      });
