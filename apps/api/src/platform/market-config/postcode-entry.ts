/** One digits-only postcode interval, both ends the same length so the compare is numeric. */
export interface PostcodeInterval {
  readonly length: number;
  readonly low: number;
  readonly high: number;
}

const RANGE = /^(\d{1,10})-(\d{1,10})$/u;
const EXACT = /^[A-Z0-9]{1,10}$/u;

export class InvalidPostcodeEntryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidPostcodeEntryError';
  }
}

export type PostcodeEntry =
  | { readonly kind: 'exact'; readonly value: string }
  | { readonly kind: 'interval'; readonly interval: PostcodeInterval };

/** Upper-case ASCII without whitespace, so "sw1a 1aa" and "SW1A1AA" are the same postcode. */
export function normalisePostcode(postcode: string): string {
  return postcode.replace(/\s+/gu, '').toUpperCase();
}

/**
 * The one grammar for a postcode entry in configuration (ServiceArea files and Market
 * timezone exceptions): an exact postcode of ASCII letters and digits, or a digits-only range
 * whose ends have the same length, low to high. A hyphen therefore always means a range; a
 * Market whose real postcodes contain a hyphen cannot list them until the grammar grows.
 */
export function parsePostcodeEntry(entry: string): PostcodeEntry {
  const value = normalisePostcode(entry);
  const range = RANGE.exec(value);
  if (range !== null) {
    const [, from = '', to = ''] = range;
    if (from.length !== to.length || Number(from) > Number(to)) {
      throw new InvalidPostcodeEntryError(
        `range "${entry}" must have ends of the same length, low to high` +
          ' (a hyphenated postcode cannot be listed as an exact entry)',
      );
    }
    return {
      kind: 'interval',
      interval: { length: from.length, low: Number(from), high: Number(to) },
    };
  }
  if (!EXACT.test(value)) {
    throw new InvalidPostcodeEntryError(
      `"${entry}" is not a postcode (ASCII letters and digits) or a digit range`,
    );
  }
  if (/^\d+$/u.test(value)) {
    return {
      kind: 'interval',
      interval: { length: value.length, low: Number(value), high: Number(value) },
    };
  }
  return { kind: 'exact', value };
}

export function intervalsOverlap(a: PostcodeInterval, b: PostcodeInterval): boolean {
  return a.length === b.length && a.low <= b.high && b.low <= a.high;
}

export interface ParsedPostcodes {
  readonly intervals: readonly PostcodeInterval[];
  readonly exact: ReadonlySet<string>;
}

export function parsePostcodeEntries(entries: readonly string[]): ParsedPostcodes {
  const intervals: PostcodeInterval[] = [];
  const exact = new Set<string>();
  for (const entry of entries) {
    const parsed = parsePostcodeEntry(entry);
    if (parsed.kind === 'exact') exact.add(parsed.value);
    else intervals.push(parsed.interval);
  }
  return { intervals, exact };
}

/** True when two parsed sets claim a common postcode. */
export function postcodesClash(a: ParsedPostcodes, b: ParsedPostcodes): boolean {
  return (
    [...a.exact].some((value) => b.exact.has(value)) ||
    a.intervals.some((x) => b.intervals.some((y) => intervalsOverlap(x, y)))
  );
}

/** The entry as configuration writes it: "4205", "4000-4179" (ends zero-padded), "SW1A1AA". */
export function postcodeEntryText(entry: PostcodeEntry): string {
  if (entry.kind === 'exact') return entry.value;
  const { length, low, high } = entry.interval;
  const pad = (value: number): string => String(value).padStart(length, '0');
  return low === high ? pad(low) : `${pad(low)}-${pad(high)}`;
}

/**
 * The entries of one area with overlapping intervals of the same length merged and repeated exact
 * postcodes dropped, in first-seen order, so the store's exclusion constraint (no postcode twice)
 * also holds inside one area. The postcodes answered are the same set; a merged interval takes
 * the place of its last part in the list.
 */
export function storableEntries(entries: readonly string[]): PostcodeEntry[] {
  const out: PostcodeEntry[] = [];
  for (const text of entries) {
    const entry = parsePostcodeEntry(text);
    if (entry.kind === 'exact') {
      if (!out.some((kept) => kept.kind === 'exact' && kept.value === entry.value)) out.push(entry);
      continue;
    }
    let merged = entry.interval;
    for (let index = out.length - 1; index >= 0; index -= 1) {
      const kept = out[index]!;
      if (kept.kind === 'interval' && intervalsOverlap(kept.interval, merged)) {
        merged = {
          length: merged.length,
          low: Math.min(merged.low, kept.interval.low),
          high: Math.max(merged.high, kept.interval.high),
        };
        out.splice(index, 1);
      }
    }
    out.push({ kind: 'interval', interval: merged });
  }
  return out;
}
