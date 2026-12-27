import { parseMinorUnits, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { readActivities } from './activities';
import {
  MAX_RATE,
  MAX_RATE_ROWS,
  type ProgramPromise,
  type ProgramVersion,
  type RateRow,
} from './program-terms';
import { isObject, isUuid, readRewards, type FieldIssue, type RewardDraft } from './rewards';

// What an admin sends to become the next version of the points program (marketing plan PR 6.2).
// Pure: the Market's limits, its plans and the time come in as arguments.

export const MAX_EXPIRY_MONTHS = 60;
/** The time the notices themselves have to go out. */
const SENDING_DAYS = 1;
/** How far ahead a start may be set: past the longest notice (a year) and the start of a month. */
export const MAX_AHEAD_DAYS = 400;

export type ProgramDraft = ProgramPromise<RewardDraft>;

/** A plan of the buyers' club that rates and rewards can name. */
export interface PlanColumn {
  readonly id: Id<'MembershipPlan'>;
  readonly name: string;
  readonly programName: string;
  /** Members can be on it: it has a published version. */
  readonly published: boolean;
}

export interface DraftFacts {
  readonly plans: readonly PlanColumn[];
  /** The version in force. */
  readonly current: ProgramVersion | null;
  /** The most money one reward may give. */
  readonly maxRewardMinor: bigint;
  /** The least points of a free delivery and of one month of a plan: they have no price to check. */
  readonly minDeliveryPoints: number;
  readonly minPlanMonthPoints: number;
}

function readRows(value: unknown, facts: DraftFacts, issues: FieldIssue[]): readonly RateRow[] {
  if (!Array.isArray(value) || value.length === 0) {
    issues.push({ path: 'rates', code: 'type' });
    return [];
  }
  if (value.length > MAX_RATE_ROWS) {
    issues.push({ path: 'rates', code: 'too-many' });
    return [];
  }
  // A plan that was retired since keeps the rate it has: its members may still be on it.
  const known = new Set<string>([
    ...facts.plans.map(({ id }) => id),
    ...(facts.current?.rows ?? []).flatMap(({ plans }) => [...plans.keys()]),
  ]);
  const rows: RateRow[] = [];
  for (const [index, given] of (value as unknown[]).entries()) {
    const path = `rates.${index}`;
    if (!isObject(given) || !isObject(given.plans)) {
      issues.push({ path, code: 'type' });
      continue;
    }
    if (Object.keys(given).some((key) => !['fromMinor', 'on', 'base', 'plans'].includes(key))) {
      issues.push({ path, code: 'unknown-field' });
    }
    const rate = (raw: unknown, at: string): number => {
      if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
        issues.push({ path: `${path}.${at}`, code: 'value' });
        return 0;
      }
      if (raw > MAX_RATE) issues.push({ path: `${path}.${at}`, code: 'too-much' });
      return raw;
    };
    const from = parseMinorUnits(given.fromMinor, 12);
    const fromMinor = from.ok ? from.value : 0n;
    const above = rows.at(-1);
    if (!from.ok) issues.push({ path: `${path}.fromMinor`, code: 'value' });
    else if (above === undefined ? fromMinor !== 0n : fromMinor <= above.fromMinor) {
      issues.push({ path: `${path}.fromMinor`, code: 'order' });
    }
    // The first row is the rate of every order, so it is always on.
    if (typeof given.on !== 'boolean' || (above === undefined && !given.on)) {
      issues.push({ path: `${path}.on`, code: 'value' });
    }
    const plans = Object.entries(given.plans).map(([id, raw]): [string, number] => {
      if (!known.has(id)) issues.push({ path: `${path}.plans`, code: 'unknown-plan' });
      return [id, rate(raw, `plans.${isUuid(id) ? id : ''}`)];
    });
    rows.push({
      fromMinor,
      on: given.on === true,
      base: rate(given.base, 'base'),
      plans: new Map(plans),
    });
  }
  return rows;
}

function checkRewards(
  rewards: readonly RewardDraft[],
  facts: DraftFacts,
  issues: FieldIssue[],
): void {
  const before = new Map(facts.current?.rewards.map((one) => [one.id, one]));
  for (const [index, { id, on, points, benefit }] of rewards.entries()) {
    const wrong = (field: string, code: string) =>
      issues.push({ path: `rewards.${index}.${field}`, code });
    const earlier = id === null ? undefined : before.get(id);
    const was = earlier?.benefit;
    if (id !== null && was === undefined) wrong('id', 'unknown');
    // Another kind or plan is another reward: under the same id nothing could be compared.
    if (was !== undefined && was.kind !== benefit.kind) wrong('kind', 'changed');
    if (was?.kind === 'PLAN' && benefit.kind === 'PLAN' && was.planId !== benefit.planId) {
      wrong('planId', 'changed');
    }
    if ('amountMinor' in benefit && benefit.amountMinor > facts.maxRewardMinor) {
      wrong('amountMinor', 'too-much');
    }
    if (benefit.kind === 'COUPON' && benefit.minSpendMinor < benefit.amountMinor) {
      wrong('minSpendMinor', 'below-amount');
    }
    const least =
      benefit.kind === 'FREE_DELIVERY'
        ? facts.minDeliveryPoints
        : benefit.kind === 'PLAN'
          ? facts.minPlanMonthPoints * benefit.months
          : 0;
    if (on && points < least) wrong('points', 'too-few');
    // One that is offered now may stay when its plan was retired: taking it off is a loss, and would
    // hold every other change back for the notice time.
    if (benefit.kind === 'PLAN' && on && earlier?.on !== true) {
      const plan = facts.plans.find((one) => one.id === benefit.planId);
      if (plan === undefined || !plan.published) wrong('planId', 'unavailable');
    }
  }
}

/** The draft of a request, with everything that is wrong with it. */
export function readProgramDraft(
  input: {
    readonly rates?: unknown;
    readonly rewards?: unknown;
    readonly expiryMonths?: unknown;
    /** Null: none. Left out: as in the version in force. */
    readonly activities?: unknown;
  },
  facts: DraftFacts,
): { readonly draft: ProgramDraft; readonly issues: readonly FieldIssue[] } {
  const issues: FieldIssue[] = [];
  const rows = readRows(input.rates, facts, issues);
  const badRewards: FieldIssue[] = [];
  const rewards = readRewards(input.rewards, badRewards);
  // The rules below name rewards by their place, which holds only while every one was read.
  if (badRewards.length === 0) checkRewards(rewards, facts, badRewards);
  issues.push(...badRewards);
  const months = input.expiryMonths;
  const valid = typeof months === 'number' && Number.isInteger(months) && months >= 1;
  if (!valid) issues.push({ path: 'expiryMonths', code: 'value' });
  else if (months > MAX_EXPIRY_MONTHS) issues.push({ path: 'expiryMonths', code: 'too-much' });
  const activities =
    input.activities === undefined
      ? (facts.current?.activities ?? null)
      : input.activities === null
        ? null
        : readActivities(input.activities, issues);
  return { draft: { rows, rewards, expiryMonths: valid ? months : 1, activities }, issues };
}

const startOfDay = (day: Temporal.PlainDate, zone: string) => day.toZonedDateTime(zone).toInstant();

/**
 * The first Market day on which a change that takes something away may start: buyers hear of it
 * `noticeDays` before (R20; the law and tax rule `points-notice`).
 */
export function earliestWorseStart(
  now: Temporal.Instant,
  zone: string,
  noticeDays: number,
): Temporal.PlainDate {
  const told = now.add({ hours: (noticeDays + SENDING_DAYS) * 24 });
  const day = told.toZonedDateTimeISO(zone).toPlainDate();
  return Temporal.Instant.compare(startOfDay(day, zone), told) < 0 ? day.add({ days: 1 }) : day;
}

/** What a change takes away: from the program itself, and from the missions of a month. */
export interface Takes {
  readonly worse: boolean;
  readonly missions: boolean;
}

/**
 * The first Market day a change may start; null: now. One that takes missions away starts with a
 * month, so that no buyer's month changes under way.
 */
export function earliestStart(
  { worse, missions }: Takes,
  now: Temporal.Instant,
  zone: string,
  noticeDays: number,
): Temporal.PlainDate | null {
  if (!worse && !missions) return null;
  const day = worse
    ? earliestWorseStart(now, zone, noticeDays)
    : now.toZonedDateTimeISO(zone).toPlainDate().add({ days: 1 });
  return !missions || day.day === 1 ? day : day.with({ day: 1 }).add({ months: 1 });
}

/**
 * When the change starts: a Market day (`YYYY-MM-DD`) from its first moment, or now for null. One
 * that takes something away needs a day that leaves the time for the notice, or begins a month.
 */
export function readStart(
  raw: unknown,
  { worse, missions }: Takes,
  now: Temporal.Instant,
  zone: string,
  noticeDays: number,
): { readonly at: Temporal.Instant } | { readonly issue: FieldIssue } {
  const refused = (code: string) => ({ issue: { path: 'startsOn', code } });
  if (raw === null || raw === undefined) {
    return worse ? refused('notice') : missions ? refused('month-start') : { at: now };
  }
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return refused('format');
  let day: Temporal.PlainDate;
  try {
    day = Temporal.PlainDate.from(raw, { overflow: 'reject' });
  } catch {
    return refused('format');
  }
  const today = now.toZonedDateTimeISO(zone).toPlainDate();
  if (worse && Temporal.PlainDate.compare(day, earliestWorseStart(now, zone, noticeDays)) < 0)
    return refused('notice');
  if (Temporal.PlainDate.compare(day, today) <= 0) return refused('too-soon');
  if (Temporal.PlainDate.compare(day, today.add({ days: MAX_AHEAD_DAYS })) > 0)
    return refused('too-far');
  if (missions && day.day !== 1) return refused('month-start');
  return { at: startOfDay(day, zone) };
}

const NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} '’&.-]{0,29}$/u;

/** The name buyers see for the points; null when it is not one line of 1 to 30 plain characters. */
export function readProgramName(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  const name = raw.normalize('NFC').replace(/ +/g, ' ').trim();
  return NAME.test(name) ? name : null;
}
