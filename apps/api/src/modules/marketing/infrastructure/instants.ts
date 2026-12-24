import { Temporal } from '@mondapac/shared-kernel';

export const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
export const fromDate = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** A calendar day as Prisma's `@db.Date` value: midnight UTC of that day. */
export const dayToDate = (day: Temporal.PlainDate): Date => new Date(`${day.toString()}T00:00:00Z`);
export const dayFromDate = (date: Date): Temporal.PlainDate =>
  Temporal.PlainDate.from(date.toISOString().slice(0, 10));
