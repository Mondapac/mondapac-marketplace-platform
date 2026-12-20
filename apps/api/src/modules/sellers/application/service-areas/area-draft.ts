import {
  InvalidPostcodeEntryError,
  parsePostcodeEntries,
  parsePostcodeEntry,
  postcodeEntryText,
  storableEntries,
  type ParsedPostcodes,
  type PostcodeEntry,
  type PostcodeInterval,
} from '../../../../platform/market-config/postcode-entry';
import type { StoredServiceArea } from '../../../../platform/market-config/service-area-store';
import type { ServiceAreaRules } from '../ports/service-area-rules';

/** At most this many postcode entries per area: a city is a few dozen ranges. */
export const MAX_AREA_ENTRIES = 200;
const MAX_ENTRY_LENGTH = 25;
/** An area code: lower-case letters, digits and hyphens, fixed once the area is saved. */
export const AREA_CODE = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const MAX_NAME_LENGTH = 80;
const MAX_NOTE_LENGTH = 500;

/** Why one postcode entry of the form is refused. */
export type AreaEntryProblemCode =
  /** Not a postcode or a range low to high with ends of one length. */
  | 'invalid'
  /** An end does not match the Market's postcode pattern. */
  | 'pattern'
  /** Not inside the chosen region's postcode ranges. */
  | 'region'
  /** Another area (not archived) already holds at least one of its postcodes. */
  | 'taken';

export interface AreaEntryProblem {
  /** The entry as typed, trimmed, at most 25 characters. */
  readonly entry: string;
  readonly code: AreaEntryProblemCode;
  /** For `taken`: the code of the area that holds it. */
  readonly area?: string;
}

/** The outcome of checking an area's postcode list (no write). */
export interface AreaDraftCheck {
  /** The entries as the store will write them (overlaps inside the list merged), when valid. */
  readonly entries: readonly string[];
  /** How many postcodes the valid entries cover (each number of a range counts). */
  readonly postcodeCount: number;
  readonly problems: readonly AreaEntryProblem[];
}

export interface FieldProblem {
  readonly path: string;
  readonly code: string;
}

const pad = (value: number, length: number): string => String(value).padStart(length, '0');

/** How many postcodes the storable entries cover. */
export function postcodeCount(entries: readonly PostcodeEntry[]): number {
  let count = 0;
  for (const entry of entries) {
    count += entry.kind === 'exact' ? 1 : entry.interval.high - entry.interval.low + 1;
  }
  return count;
}

/** Whether every postcode of `interval` lies in the union of the same-length `ranges`. */
function intervalInside(
  interval: PostcodeInterval,
  ranges: readonly (readonly [number, number])[],
): boolean {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  let next = interval.low;
  for (const [low, high] of sorted) {
    if (low > next) break;
    if (high >= next) next = high + 1;
    if (next > interval.high) return true;
  }
  return next > interval.high;
}

/** Whether the entry lies inside the region's postcode ranges (no ranges: not checked). */
function insideRegion(
  entry: PostcodeEntry,
  ranges: readonly (readonly [string, string])[],
): boolean {
  if (ranges.length === 0) return true;
  if (entry.kind === 'exact') {
    return ranges.some(
      ([from, to]) =>
        entry.value.length === from.length && from <= entry.value && entry.value <= to,
    );
  }
  const { length } = entry.interval;
  const numeric = ranges
    .filter(([from, to]) => from.length === length && /^\d+$/u.test(from) && /^\d+$/u.test(to))
    .map(([from, to]) => [Number(from), Number(to)] as const);
  return intervalInside(entry.interval, numeric);
}

/** Whether `entry` claims a postcode `other` holds. */
function clashes(entry: PostcodeEntry, other: ParsedPostcodes): boolean {
  if (entry.kind === 'exact') return other.exact.has(entry.value);
  const { length, low, high } = entry.interval;
  return other.intervals.some((x) => x.length === length && x.low <= high && low <= x.high);
}

/**
 * Checks an area's postcode list (ADR-0060 decision 5) against the Market's pattern, the chosen
 * region's ranges and every other area that is not archived (`others` leaves out the area being
 * edited). Pure: the caller reads the areas in its unit. Repeated or overlapping entries of one
 * list are merged, never refused.
 */
export function checkAreaDraft(
  entries: readonly string[],
  region: string | null,
  rules: ServiceAreaRules,
  others: readonly StoredServiceArea[],
): AreaDraftCheck {
  const problems: AreaEntryProblem[] = [];
  const valid: string[] = [];
  const held = others
    .filter((area) => !area.archived)
    .map((area) => ({ code: area.code, parsed: parsePostcodeEntries(area.postcodes) }));
  const ranges = region === null ? [] : (rules.regions.get(region) ?? []);
  for (const typed of entries) {
    const shown = typed.trim().slice(0, MAX_ENTRY_LENGTH);
    let entry: PostcodeEntry;
    try {
      entry = parsePostcodeEntry(typed);
    } catch (error) {
      if (!(error instanceof InvalidPostcodeEntryError)) throw error;
      problems.push({ entry: shown, code: 'invalid' });
      continue;
    }
    const ends =
      entry.kind === 'exact'
        ? [entry.value]
        : [
            pad(entry.interval.low, entry.interval.length),
            pad(entry.interval.high, entry.interval.length),
          ];
    if (rules.postcodePattern !== null && ends.some((end) => !rules.postcodePattern!.test(end))) {
      problems.push({ entry: shown, code: 'pattern' });
      continue;
    }
    if (region !== null && !insideRegion(entry, ranges)) {
      problems.push({ entry: shown, code: 'region' });
      continue;
    }
    const holder = held.find((area) => clashes(entry, area.parsed));
    if (holder !== undefined) {
      problems.push({ entry: shown, code: 'taken', area: holder.code });
      continue;
    }
    valid.push(postcodeEntryText(entry));
  }
  const storable = storableEntries(valid);
  return {
    entries: storable.map(postcodeEntryText),
    postcodeCount: postcodeCount(storable),
    problems,
  };
}

/** Whether `next` still holds every postcode of `current` (the area does not shrink). */
export function holdsAll(current: readonly string[], next: readonly string[]): boolean {
  const before = parsePostcodeEntries(current);
  const after = parsePostcodeEntries(next);
  for (const value of before.exact) if (!after.exact.has(value)) return false;
  for (const interval of before.intervals) {
    const same = after.intervals
      .filter((x) => x.length === interval.length)
      .map((x) => [x.low, x.high] as const);
    if (!intervalInside(interval, same)) return false;
  }
  return true;
}

/** The form's fields as they came, before checks. */
export interface AreaFormInput {
  readonly name: string;
  readonly region: string | null;
  readonly postcodes: readonly string[];
  readonly note: string | null;
}

export interface ParsedAreaForm {
  /** Null when a field is refused (`fields` says which). */
  readonly form: AreaFormInput | null;
  readonly fields: FieldProblem[];
  /** The body as an object, for the route's own keys. */
  readonly raw: Record<string, unknown>;
}

/**
 * A note as a name, except that the zero-width non-joiner and joiner (U+200C, U+200D) are kept:
 * Persian and Arabic notes need them (Hassan's third review of #1958).
 */
function isPlainNote(value: string): boolean {
  return !/(?![\u200C\u200D])[\p{C}\p{Zl}\p{Zp}]/u.test(value);
}

function isPlainText(value: string): boolean {
  // No control, format (bidi overrides such as U+202E), unassigned or private-use characters and
  // no line or paragraph separators: a name is shown in panels and on the storefront map, a note
  // in History (Hassan's review of #1958, as in #1950).
  return !/[\p{C}\p{Zl}\p{Zp}]/u.test(value);
}

/**
 * Reads the closed body of the area form: `name` (English, 1 to 80 characters), `region` (a region
 * of the Market or null), `postcodes` (1 to 200 entries) and an optional `note` (1 to 500), plus the
 * `extra` keys the route adds (`code` to create, `expectedVersion` to edit).
 */
export function parseAreaForm(
  body: unknown,
  extra: readonly string[],
  regions: ReadonlyMap<string, unknown>,
): ParsedAreaForm {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { form: null, fields: [{ path: '', code: 'type' }], raw: {} };
  }
  const raw = body as Record<string, unknown>;
  const allowed = ['name', 'region', 'postcodes', 'note', ...extra];
  const fields: FieldProblem[] = [];
  for (const key of Object.keys(raw).sort()) {
    if (!allowed.includes(key)) fields.push({ path: key.slice(0, 64), code: 'unknown-field' });
  }
  const { name, region, postcodes, note } = raw;
  let cleanName = '';
  if (typeof name !== 'string') {
    fields.push({ path: 'name', code: name === undefined ? 'required' : 'type' });
  } else {
    cleanName = name.trim().normalize('NFC');
    if (cleanName.length === 0) fields.push({ path: 'name', code: 'required' });
    else if (cleanName.length > MAX_NAME_LENGTH) fields.push({ path: 'name', code: 'too-long' });
    else if (!isPlainText(cleanName)) fields.push({ path: 'name', code: 'format' });
  }
  if (region !== null && region !== undefined) {
    if (typeof region !== 'string') fields.push({ path: 'region', code: 'type' });
    else if (!regions.has(region)) fields.push({ path: 'region', code: 'value' });
  }
  let list: string[] = [];
  if (!Array.isArray(postcodes)) {
    fields.push({ path: 'postcodes', code: postcodes === undefined ? 'required' : 'type' });
  } else if (postcodes.length > MAX_AREA_ENTRIES) {
    fields.push({ path: 'postcodes', code: 'too-many' });
  } else if (
    postcodes.some((entry) => typeof entry !== 'string' || entry.length > MAX_ENTRY_LENGTH)
  ) {
    fields.push({ path: 'postcodes', code: 'type' });
  } else {
    list = (postcodes as string[]).map((entry) => entry.trim()).filter((entry) => entry !== '');
    if (list.length === 0) fields.push({ path: 'postcodes', code: 'required' });
  }
  let cleanNote: string | null = null;
  if (note !== undefined && note !== null) {
    if (typeof note !== 'string') fields.push({ path: 'note', code: 'type' });
    else {
      const trimmed = note.trim();
      if (trimmed.length > MAX_NOTE_LENGTH) fields.push({ path: 'note', code: 'too-long' });
      else if (!isPlainNote(trimmed)) fields.push({ path: 'note', code: 'format' });
      else if (trimmed.length > 0) cleanNote = trimmed;
    }
  }
  if (fields.length > 0) return { form: null, fields, raw };
  return {
    form: {
      name: cleanName,
      region: typeof region === 'string' ? region : null,
      postcodes: list,
      note: cleanNote,
    },
    fields,
    raw,
  };
}

/** The most fleets one area may list (a Market configures a handful). */
const MAX_AREA_FLEETS = 20;

/**
 * The optional `fleets` field of the area form (ADR-0060 phase 5): the codes of the city fleets
 * that serve the area, each one of `offered` and listed once. Answers the codes sorted (as the
 * store lists them), or null when the field is absent (an edit then keeps the area's fleets, a new
 * area gets none). A refused field adds its problem to `fields` and answers null.
 */
export function parseFleets(
  raw: Record<string, unknown>,
  offered: readonly { readonly code: string }[],
  fields: FieldProblem[],
): readonly string[] | null {
  const value = raw['fleets'];
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    fields.push({ path: 'fleets', code: 'type' });
    return null;
  }
  if (value.length > MAX_AREA_FLEETS) {
    fields.push({ path: 'fleets', code: 'too-many' });
    return null;
  }
  const codes = value as string[];
  const known = new Set(offered.map((fleet) => fleet.code));
  if (new Set(codes).size !== codes.length || codes.some((code) => !known.has(code))) {
    fields.push({ path: 'fleets', code: 'value' });
    return null;
  }
  return [...codes].sort();
}

/** A positive safe integer, as `expectedVersion` must be. */
export const isVersion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
