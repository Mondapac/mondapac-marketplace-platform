import { Temporal } from '@mondapac/shared-kernel';

// The date on the pack of a near-expiry sale (marketing plan PR 2.4): a seller's flash sale of units
// whose use-by or best-before date is close, so that good food is sold and not thrown away. The date
// is the seller's word about the pack and is shown to the buyer with the sale price, before they pay.
// Pure.

/** `USE_BY`: not to be eaten after it. `BEST_BEFORE`: the quality is only promised until it. */
export const PACK_DATE_KINDS = ['USE_BY', 'BEST_BEFORE'] as const;
export type PackDateKind = (typeof PACK_DATE_KINDS)[number];

export interface PackDate {
  readonly kind: PackDateKind;
  /** The calendar day as the pack says it, `YYYY-MM-DD`: a day has no zone. */
  readonly date: string;
}

export const samePackDate = (a: PackDate | null, b: PackDate | null): boolean =>
  a === null || b === null ? a === b : a.kind === b.kind && a.date === b.date;

/** A real calendar day written `YYYY-MM-DD`, from the years a pack can carry; else null. */
export function packDayOf(raw: unknown): string | null {
  if (typeof raw !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/u.test(raw)) return null;
  try {
    return Temporal.PlainDate.from(raw, { overflow: 'reject' }).toString();
  } catch {
    return null;
  }
}

/** The end of that day on the clock of `timeZone`: the sale is over by then. */
export const endOfPackDate = (packDate: PackDate, timeZone: string): Temporal.Instant =>
  Temporal.PlainDate.from(packDate.date).add({ days: 1 }).toZonedDateTime(timeZone).toInstant();
