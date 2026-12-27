import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import { startOfDay, type FieldIssue } from './rate-version';

// Mondapac's own registration for the Market's indirect tax (ADR-0073 decision 6), as dated periods:
// registered or not from a day on. Before the first one the status is unknown, which is never "not
// registered". A period holds until the next one starts, so its end is worked out and never stored.
// A period is prepared as a draft, recorded with a reason and a two-step code, and only ends: replaced
// by its correction or withdrawn.

const EARLIEST_START = Temporal.Instant.from('2000-01-01T00:00:00Z');
/** How far ahead a start may lie: a later one is a typing mistake. */
const LATEST_AHEAD = { hours: 24 * 366 } as const;

export const OWN_REGISTRATION_STATUSES = ['draft', 'recorded', 'replaced', 'withdrawn'] as const;
export type OwnRegistrationStatus = (typeof OWN_REGISTRATION_STATUSES)[number];

/** One recorded period, as the rules below need it. */
export interface OwnPeriod {
  readonly id: Id<'TaxOwnRegistration'>;
  readonly registered: boolean;
  readonly startsAt: Temporal.Instant;
}

export interface OwnRegistrationContent {
  readonly registered: boolean;
  /** The day the admin named, and its first moment in the Market's zone. */
  readonly startsOn: Temporal.PlainDate;
  readonly startsAt: Temporal.Instant;
  readonly timeZone: string;
  /** The recorded period this one corrects; null: a new period after the last one. */
  readonly replacesId: Id<'TaxOwnRegistration'> | null;
}

export interface TimeSpan {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

const compare = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b);

/** The period in force at an instant; null: the status is unknown. The order of `periods` is free. */
export function ownPeriodAt<T extends OwnPeriod>(
  periods: readonly T[],
  instant: Temporal.Instant,
): T | null {
  return periods
    .filter(({ startsAt }) => compare(startsAt, instant) <= 0)
    .reduce<T | null>(
      (latest, period) =>
        latest === null || compare(period.startsAt, latest.startsAt) > 0 ? period : latest,
      null,
    );
}

/**
 * The recorded periods with `change` among them, oldest first, or what is wrong with it. A new period
 * starts after the last one; a correction stays between the neighbours of the period it corrects; and
 * two periods that follow each other never say the same, because nothing would change at the second.
 */
export function withPeriod(
  recorded: readonly OwnPeriod[],
  change: OwnPeriod & { readonly replacesId: Id<'TaxOwnRegistration'> | null },
): Result<readonly OwnPeriod[], FieldIssue> {
  const chain = [...recorded].sort((a, b) => compare(a.startsAt, b.startsAt));
  const { id, registered, startsAt, replacesId } = change;
  const at =
    replacesId === null ? chain.length : chain.findIndex((period) => period.id === replacesId);
  if (at === -1) return err({ path: 'replacesId', code: 'unknown' });
  const [before, target, after] = [
    chain[at - 1],
    chain[at],
    replacesId === null ? undefined : chain[at + 1],
  ];
  if (before !== undefined && compare(startsAt, before.startsAt) <= 0) {
    return err({ path: 'startsOn', code: 'not-after-previous' });
  }
  if (after !== undefined && compare(startsAt, after.startsAt) >= 0) {
    return err({ path: 'startsOn', code: 'not-before-next' });
  }
  const same =
    before?.registered === registered ||
    after?.registered === registered ||
    (target?.registered === registered && compare(target.startsAt, startsAt) === 0);
  if (same) return err({ path: 'registered', code: 'unchanged' });
  chain.splice(at, 1, { id, registered, startsAt });
  return ok(chain);
}

/**
 * The time up to `now` in which `after` gives another status than `before`: the orders placed then
 * keep the status of their day, and the admin is told how many there are.
 */
export function changedSpans(
  before: readonly OwnPeriod[],
  after: readonly OwnPeriod[],
  now: Temporal.Instant,
): readonly TimeSpan[] {
  const starts = [...before, ...after]
    .map(({ startsAt }) => startsAt)
    .filter((start) => compare(start, now) < 0)
    .sort(compare);
  return starts.flatMap((from, index) => {
    const to = starts[index + 1] ?? now;
    const changed = ownPeriodAt(before, from)?.registered !== ownPeriodAt(after, from)?.registered;
    return changed && compare(from, to) < 0 ? [{ from, to }] : [];
  });
}

/** What an admin sent, checked on its own; {@link withPeriod} then checks it beside the others. */
export function parseOwnRegistration(
  body: unknown,
  timeZone: string,
  now: Temporal.Instant,
): Result<OwnRegistrationContent, readonly FieldIssue[]> {
  const raw = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const issues: FieldIssue[] = [];
  if (typeof raw.registered !== 'boolean') issues.push({ path: 'registered', code: 'type' });
  const startsAt = startOfDay(raw.startsOn, timeZone);
  if (startsAt === null) issues.push({ path: 'startsOn', code: 'format' });
  else if (compare(startsAt, EARLIEST_START) < 0 || compare(startsAt, now.add(LATEST_AHEAD)) > 0) {
    issues.push({ path: 'startsOn', code: 'range' });
  }
  const replaces = raw.replacesId ?? null;
  const parsed = typeof replaces === 'string' ? parseId<'TaxOwnRegistration'>(replaces) : null;
  if (replaces !== null && parsed?.ok !== true) issues.push({ path: 'replacesId', code: 'format' });
  if (issues.length > 0) return err(issues);
  return ok({
    registered: raw.registered as boolean,
    startsOn: Temporal.PlainDate.from(raw.startsOn as string),
    startsAt: startsAt!,
    timeZone,
    replacesId: parsed?.ok === true ? parsed.value : null,
  });
}

/** A period as the status it gives. */
export const ownStatusOf = (period: Pick<OwnPeriod, 'registered'> | null) =>
  period === null ? 'unknown' : period.registered ? 'registered' : 'not-registered';
