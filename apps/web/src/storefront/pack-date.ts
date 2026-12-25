import type { LinePackDate, PackDate } from './types.ts';

// The date on the pack of the units a near-expiry sale sells (marketing plan PR 2.4), as the API
// sends it. The buyer sees it wherever the sale price is, and on the line in the cart and at
// checkout. Pure.

const DAY = /^\d{4}-\d{2}-\d{2}$/u;

/** The date of an answer, or undefined for ordinary stock and for a value that is not a date. */
export function packDateOf(value: unknown): PackDate | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { kind, date } = value as Record<string, unknown>;
  if (kind !== 'USE_BY' && kind !== 'BEST_BEFORE') return undefined;
  if (typeof date !== 'string' || !DAY.test(date)) return undefined;
  return Number.isNaN(Date.parse(`${date}T00:00:00Z`)) ? undefined : { kind, date };
}

/** The dates of the lines of a summary; a line of ordinary stock has none. */
export function linePackDatesOf(lines: unknown): readonly LinePackDate[] {
  if (!Array.isArray(lines)) return [];
  return (lines as unknown[]).flatMap((line): LinePackDate[] => {
    if (typeof line !== 'object' || line === null) return [];
    const { offerId, variantId, packDate } = line as Record<string, unknown>;
    const found = packDateOf(packDate);
    if (found === undefined || typeof offerId !== 'string' || typeof variantId !== 'string')
      return [];
    const { units } = packDate as { readonly units?: unknown };
    if (typeof units !== 'number' || !Number.isInteger(units) || units < 1) return [];
    return [{ offerId, variantId, units, ...found }];
  });
}
