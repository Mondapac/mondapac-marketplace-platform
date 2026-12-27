import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';

// Rate versions (ADR-0073 decision 1): the rates of a Market from a start on. A draft is edited or
// discarded; from scheduling on nothing in a version changes. "In force" and "ended" are worked out
// here, never stored. Rates are whole basis points (1000 = 10 %).

/** The highest rate a version may name (50 %). */
export const MAX_RATE_BPS = 5000;
export const MAX_CATEGORY_RATES = 20;
export const MAX_NAME_LENGTH = 80;
/** A reason an admin gives, as `catalog` asks for a category's tax rule. */
export const MIN_REASON_LENGTH = 10;
export const MAX_REASON_LENGTH = 500;
/**
 * A day's start is decided at least this long ahead: a decision commits a few seconds after its check,
 * and no order may name a version that was then cancelled, or scheduled too late. The database checks
 * the same against its own clock.
 */
const DECIDED_AHEAD = { minutes: 1 } as const;
/** How far ahead a start may lie: a later one is a typing mistake. */
const MAX_YEARS_AHEAD = 10;

export interface RateTable {
  /** Tax category code of the Market to its rate. */
  readonly categoryRatesBps: Readonly<Record<string, number>>;
  /** A delivery Mondapac books. */
  readonly deliveryRateBps: number;
  /** The tax on Mondapac's commission: kept from now on, read from tax section PR 3.4 on. */
  readonly commissionRateBps: number;
  /** A line in no category. */
  readonly defaultRateBps: number;
}

export type StoredVersionStatus = 'draft' | 'scheduled' | 'cancelled' | 'retired';
export type VersionState = 'draft' | 'scheduled' | 'in-force' | 'ended' | 'cancelled' | 'retired';

/** What {@link stateOf} and {@link tableOf} need of a stored version. */
export interface DatedRates {
  readonly id: Id<'TaxStrategy'>;
  readonly status: StoredVersionStatus;
  readonly startsAt: Temporal.Instant | null;
  readonly rates: RateTable | null;
  /** Only on a strategy of the release before: what it charges in a category it does not name. */
  readonly unnamedCategoryRateBps: number | null;
}

export interface FieldIssue {
  readonly path: string;
  readonly code: string;
}

/** When a draft starts: at the Market's midnight of a day, or as soon as it is scheduled. */
export type DraftStart =
  { readonly now: true } | { readonly now: false; readonly at: Temporal.Instant };

export interface VersionDraft {
  readonly name: string;
  readonly rates: RateTable;
  readonly start: DraftStart;
}

const isRate = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_RATE_BPS;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Midnight of a day (`YYYY-MM-DD`) in the Market's zone, or the first moment of a day whose midnight
 * does not exist there. Null when the text is no date.
 */
export function startOfDay(day: unknown, timeZone: string): Temporal.Instant | null {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  try {
    return Temporal.PlainDate.from(day, { overflow: 'reject' })
      .toZonedDateTime(timeZone)
      .toInstant();
  } catch {
    return null;
  }
}

/** Whether a start has come, or is too near to be decided any more. */
export const hasStarted = (at: Temporal.Instant, now: Temporal.Instant): boolean =>
  Temporal.Instant.compare(at, now.add(DECIDED_AHEAD)) <= 0;

/** Whether a start is still ahead, and not absurdly far. */
export function startIssue(at: Temporal.Instant, now: Temporal.Instant): 'past' | 'range' | null {
  if (hasStarted(at, now)) return 'past';
  const latest = now.toZonedDateTimeISO('UTC').add({ years: MAX_YEARS_AHEAD }).toInstant();
  return Temporal.Instant.compare(at, latest) > 0 ? 'range' : null;
}

/**
 * Checks what an admin sent and builds the draft, or lists every field at fault. A draft names a rate
 * for every tax category of the Market (`categoryCodes`), and no other.
 */
export function parseVersionDraft(
  input: unknown,
  market: { readonly categoryCodes: readonly string[]; readonly timeZone: string },
  now: Temporal.Instant,
): Result<VersionDraft, readonly FieldIssue[]> {
  const raw = isObject(input) ? input : {};
  const issues: FieldIssue[] = [];

  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (name.length < 1 || name.length > MAX_NAME_LENGTH || /\p{C}/u.test(name)) {
    issues.push({ path: 'name', code: 'length' });
  }
  const rate = (path: string, value: unknown): number => {
    if (isRate(value)) return value;
    issues.push({ path, code: 'range' });
    return 0;
  };

  const table = raw.categoryRatesBps;
  const categoryRatesBps: Record<string, number> = {};
  if (!isObject(table)) {
    issues.push({ path: 'categoryRatesBps', code: 'type' });
  } else {
    for (const code of market.categoryCodes) {
      categoryRatesBps[code] = rate(
        `categoryRatesBps.${code}`,
        Object.hasOwn(table, code) ? table[code] : undefined,
      );
    }
    for (const code of Object.keys(table).slice(0, MAX_CATEGORY_RATES)) {
      if (market.categoryCodes.includes(code)) continue;
      const path = `categoryRatesBps.${code.slice(0, 32).replace(/\p{C}/gu, '�')}`;
      issues.push({ path, code: 'unknown-category' });
    }
    if (Object.keys(table).length > MAX_CATEGORY_RATES) {
      issues.push({ path: 'categoryRatesBps', code: 'range' });
    }
  }
  const rates: RateTable = {
    categoryRatesBps,
    deliveryRateBps: rate('deliveryRateBps', raw.deliveryRateBps),
    commissionRateBps: rate('commissionRateBps', raw.commissionRateBps),
    defaultRateBps: rate('defaultRateBps', raw.defaultRateBps),
  };

  let start: DraftStart = { now: true };
  if (raw.startsNow !== true) {
    const at = startOfDay(raw.startsOn, market.timeZone);
    const issue = at === null ? 'format' : startIssue(at, now);
    if (at === null || issue !== null) issues.push({ path: 'startsOn', code: issue ?? 'format' });
    else start = { now: false, at };
  } else if (raw.startsOn !== undefined && raw.startsOn !== null) {
    issues.push({ path: 'startsOn', code: 'not-with-now' });
  }
  return issues.length > 0 ? err(issues) : ok({ name, rates, start });
}

/** An admin's reason, trimmed; null when it is too short, too long or holds control characters. */
export function parseReason(raw: unknown): string | null {
  const reason = typeof raw === 'string' ? raw.trim() : '';
  // Characters, as the database counts them.
  const { length } = Array.from(reason);
  const fits = length >= MIN_REASON_LENGTH && length <= MAX_REASON_LENGTH;
  return fits && !/[^\P{C}\n\r\t]/u.test(reason) ? reason : null;
}

/** The stored rates; null when the stored shape is not valid, so nobody guesses a rate. */
export function ratesFromStored(row: {
  readonly categoryRatesBps: unknown;
  readonly deliveryRateBps: unknown;
  readonly commissionRateBps: unknown;
  readonly defaultRateBps: unknown;
}): RateTable | null {
  const { categoryRatesBps, deliveryRateBps, commissionRateBps, defaultRateBps } = row;
  if (!isRate(deliveryRateBps) || !isRate(commissionRateBps) || !isRate(defaultRateBps))
    return null;
  if (!isObject(categoryRatesBps)) return null;
  const rates: Record<string, number> = {};
  for (const [code, value] of Object.entries(categoryRatesBps)) {
    if (!isRate(value)) return null;
    rates[code] = value;
  }
  return { categoryRatesBps: rates, deliveryRateBps, commissionRateBps, defaultRateBps };
}

/**
 * The rates a version charges in every tax category of the Market today. A category added to the
 * Market after the version was made takes its built-in rate, never the rate of "no category"
 * (ADR-0073 decision 1.4); in a strategy of the release before it takes what that one charges.
 */
export function tableOf(version: DatedRates, builtIn: RateTable): RateTable | null {
  const { rates, unnamedCategoryRateBps } = version;
  if (rates === null) return null;
  const categoryRatesBps: Record<string, number> = {};
  for (const [code, builtInRate] of Object.entries(builtIn.categoryRatesBps)) {
    categoryRatesBps[code] =
      (Object.hasOwn(rates.categoryRatesBps, code) ? rates.categoryRatesBps[code] : undefined) ??
      unnamedCategoryRateBps ??
      builtInRate;
  }
  return { ...rates, categoryRatesBps };
}

const startsBy = (version: DatedRates, instant: Temporal.Instant): boolean =>
  version.status === 'scheduled' &&
  (version.startsAt === null || Temporal.Instant.compare(version.startsAt, instant) <= 0);

/**
 * The version in force at an instant: of the scheduled ones that have started, the one with the latest
 * start. One without a start (taken over from the release before) is the earliest. Null: the
 * built-in rates.
 */
export function inForceAt<T extends DatedRates>(
  versions: readonly T[],
  instant: Temporal.Instant,
): T | null {
  return versions
    .filter((version) => startsBy(version, instant))
    .reduce<T | null>((latest, version) => {
      if (latest === null || latest.startsAt === null) return version;
      if (version.startsAt === null) return latest;
      return Temporal.Instant.compare(version.startsAt, latest.startsAt) > 0 ? version : latest;
    }, null);
}

/** What a version is at an instant, for the page. */
export function stateOf(
  version: DatedRates,
  inForceId: Id<'TaxStrategy'> | null,
  instant: Temporal.Instant,
): VersionState {
  if (version.status !== 'scheduled') return version.status;
  if (version.id === inForceId) return 'in-force';
  return startsBy(version, instant) ? 'ended' : 'scheduled';
}

/** The subject of the two-step code of a change to one row at one version (ADR-0073 decision 10.1). */
export const versionSubject = (version: {
  readonly id: Id<'TaxStrategy' | 'TaxAdviserAnswer' | 'TaxOwnRegistration'>;
  readonly version: number;
}): string => `${version.id}:${version.version}`;
