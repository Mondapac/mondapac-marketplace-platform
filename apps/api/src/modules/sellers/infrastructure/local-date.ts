import { Temporal } from '@mondapac/shared-kernel';

/** A `date` column is read and written as midnight UTC of that calendar day. */
export const toLocalDate = (date: Date): Temporal.PlainDate =>
  Temporal.PlainDate.from(date.toISOString().slice(0, 10));
export const fromLocalDate = (date: Temporal.PlainDate): Date =>
  new Date(`${date.toString()}T00:00:00Z`);
