import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { MAX_DISPUTE_LEAD_DAYS, MIN_DISPUTE_LEAD_DAYS } from './seller-dispute';
import {
  MAX_RATE_BPS,
  exclusiveRateBps,
  commissionOn,
  type ExclusiveCommissionRule,
} from './commission';
import { withDifference } from './category-difference';
import {
  higherIsWorse,
  isPayoutSetting,
  PAYOUT_SETTINGS,
  payoutDirection,
  payoutRangeOf,
  strictest,
  type ChangeDirection,
  type PayoutSetting,
} from './payout-settings';

export type { ChangeDirection } from './payout-settings';

// A change of a Market commission value (ADR-0077; commission and payout settings PR 2): what an admin may
// ask for, whether it is worse for sellers, and how long before its start it has to be decided.

/** Every setting, in the page's order. */
export const MARKET_COMMISSION_SETTINGS = [
  'general-rate',
  'exclusive-customer',
  ...PAYOUT_SETTINGS,
  'dispute-lead-days',
] as const;
export type MarketCommissionSetting = (typeof MARKET_COMMISSION_SETTINGS)[number];

export const isMarketCommissionSetting = (value: unknown): value is MarketCommissionSetting =>
  MARKET_COMMISSION_SETTINGS.includes(value as MarketCommissionSetting);

/** The value of a setting by the names of its fields; null: no lower commission. */
export type MarketCommissionValue =
  | { readonly rateBps: number }
  | (ExclusiveCommissionRule & { readonly rateBps?: undefined })
  | PayoutSettingValue
  /** Whole days before the bank's date that a seller's own dispute deadline falls. */
  | { readonly leadDays: number; readonly rateBps?: undefined }
  | null;

/** The one number of a payout setting (see payout-settings.ts). */
export interface PayoutSettingValue {
  readonly number: number;
  readonly rateBps?: undefined;
}

export interface CommissionField {
  readonly name: 'rateBps' | 'reductionBps' | 'floorBps' | 'months' | 'number' | 'leadDays';
  readonly min: number;
  readonly max: number;
  /**
   * Whether a seller keeps less when this number goes up. Null: neither way costs a seller money, so a
   * change waits for nothing and sellers are told once it holds.
   */
  readonly higherIsWorse: boolean | null;
}

/** The fields of the other settings with their limits: the CHECKs of the table hold the same numbers. */
export const COMMISSION_FIELDS: Readonly<
  Record<Exclude<MarketCommissionSetting, PayoutSetting>, readonly CommissionField[]>
> = {
  'general-rate': [{ name: 'rateBps', min: 0, max: MAX_RATE_BPS, higherIsWorse: true }],
  'exclusive-customer': [
    { name: 'reductionBps', min: 1, max: 10_000, higherIsWorse: false },
    { name: 'floorBps', min: 0, max: MAX_RATE_BPS, higherIsWorse: true },
    { name: 'months', min: 1, max: 60, higherIsWorse: false },
  ],
  'dispute-lead-days': [
    {
      name: 'leadDays',
      min: MIN_DISPUTE_LEAD_DAYS,
      max: MAX_DISPUTE_LEAD_DAYS,
      // Design v3, "the rest": it moves no money and never touches a dispute that is open.
      higherIsWorse: null,
    },
  ],
};

/** The fields of a setting in a Market; `minimumCap`: the most a payout minimum may be there. */
export const fieldsOf = (
  setting: MarketCommissionSetting,
  minimumCap: number,
): readonly CommissionField[] =>
  isPayoutSetting(setting)
    ? [
        {
          name: 'number',
          ...payoutRangeOf(setting, minimumCap),
          higherIsWorse: higherIsWorse(setting),
        },
      ]
    : COMMISSION_FIELDS[setting];

/** What is worse for sellers is told 30 days ahead (owner decision, 26 Dec 2026). */
export const WORSE_NOTICE_HOURS = 720;
/** What is better for sellers costs Mondapac: 72 hours in which another admin can stop it. */
export const BETTER_NOTICE_HOURS = 72;
/** How far ahead a start may lie: a later one is a typing mistake. */
const MAX_DAYS_AHEAD = 366;
/** The database refuses a start or a cancellation nearer than a minute; this leaves it room. */
const DECIDED_AHEAD = { minutes: 2 } as const;

const numbersOf = (value: MarketCommissionValue): Readonly<Record<string, unknown>> => ({
  ...value,
});

/** One number of a value; null where the value has none. */
export function fieldOf(
  value: MarketCommissionValue,
  name: CommissionField['name'],
): number | null {
  const found = numbersOf(value)[name];
  return typeof found === 'number' ? found : null;
}

export interface FieldIssue {
  readonly path: string;
  readonly code: string;
}

/** The value an admin asks for, or every field at fault: exactly the setting's fields, in their limits. */
export function parseCommissionValue(
  fields: readonly CommissionField[],
  raw: unknown,
):
  | { readonly value: NonNullable<MarketCommissionValue>; readonly issues: null }
  | { readonly value: null; readonly issues: readonly FieldIssue[] } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { value: null, issues: [{ path: 'value', code: 'type' }] };
  }
  const given = raw as Record<string, unknown>;
  const issues: FieldIssue[] = [];
  for (const { name, min, max } of fields) {
    const number = Object.hasOwn(given, name) ? given[name] : undefined;
    const fits =
      typeof number === 'number' && Number.isInteger(number) && number >= min && number <= max;
    if (!fits) issues.push({ path: `value.${name}`, code: 'range' });
  }
  if (Object.keys(given).some((key) => !fields.some(({ name }) => name === key))) {
    issues.push({ path: 'value', code: 'type' });
  }
  if (issues.length > 0) return { value: null, issues };
  const value = Object.fromEntries(fields.map(({ name }) => [name, given[name]]));
  return { value: value as unknown as NonNullable<MarketCommissionValue>, issues: null };
}

/** What a change does to a seller, field by field. A first lower commission is better in every field. */
export function directionsOf(
  setting: MarketCommissionSetting,
  before: MarketCommissionValue,
  after: MarketCommissionValue,
): readonly { readonly field: CommissionField['name']; readonly direction: ChangeDirection }[] {
  if (isPayoutSetting(setting)) {
    return [{ field: 'number', direction: payoutValueDirection(setting, before, after) }];
  }
  return COMMISSION_FIELDS[setting].map(({ name, higherIsWorse }) => {
    const from = fieldOf(before, name);
    const to = fieldOf(after, name);
    if (from === to) return { field: name, direction: 'same' };
    if (higherIsWorse === null) return { field: name, direction: 'neutral' };
    // No lower commission at all is the worst a rule can be.
    if (from === null) return { field: name, direction: 'better' };
    if (to === null) return { field: name, direction: 'worse' };
    return { field: name, direction: to > from === higherIsWorse ? 'worse' : 'better' };
  });
}

/** A payout setting always has a number: a value without one is damaged. */
function payoutValueDirection(
  setting: PayoutSetting,
  before: MarketCommissionValue,
  after: MarketCommissionValue,
): ChangeDirection {
  const [from, to] = [fieldOf(before, 'number'), fieldOf(after, 'number')];
  if (from === null || to === null) throw new Error('commission-payouts.market-commission-invalid');
  return payoutDirection(setting, from, to);
}

/** The whole change as its strictest field: how long it waits, and who is told of it when. */
export const directionOf = (
  setting: MarketCommissionSetting,
  before: MarketCommissionValue,
  after: MarketCommissionValue,
): ChangeDirection =>
  strictest(directionsOf(setting, before, after).map(({ direction }) => direction));

/** One field that gets worse makes the whole change worse: sellers are told of it, and it waits longest. */
export const isWorseForSellers = (
  setting: MarketCommissionSetting,
  before: MarketCommissionValue,
  after: MarketCommissionValue,
): boolean => directionOf(setting, before, after) === 'worse';

export const sameValue = (
  setting: MarketCommissionSetting,
  a: MarketCommissionValue,
  b: MarketCommissionValue,
): boolean => directionOf(setting, a, b) === 'same';

/** 0: from the next day on, or at once. */
export const noticeHoursOf = (direction: ChangeDirection): 0 | 72 | 720 =>
  direction === 'worse' ? WORSE_NOTICE_HOURS : direction === 'better' ? BETTER_NOTICE_HOURS : 0;

/** The start of a change that waits for nothing: as soon as the database allows. */
export const startAtOnce = (now: Temporal.Instant): Temporal.Instant => now.add(DECIDED_AHEAD);

/** Midnight (or the first moment) of a day `YYYY-MM-DD` in the Market's zone; null: no such day. */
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

/** The first day in the Market's zone whose start is at least the notice away. */
export function earliestDay(
  noticeHours: number,
  now: Temporal.Instant,
  timeZone: string,
): Temporal.PlainDate {
  const ready = now.add({ hours: noticeHours, ...DECIDED_AHEAD });
  const day = ready.toZonedDateTimeISO(timeZone).toPlainDate();
  const start = day.toZonedDateTime(timeZone).toInstant();
  return Temporal.Instant.compare(start, ready) < 0 ? day.add({ days: 1 }) : day;
}

/** Whether a day is further away than anybody plans. */
export const isTooFar = (at: Temporal.Instant, now: Temporal.Instant): boolean =>
  Temporal.Instant.compare(at, now.add({ hours: MAX_DAYS_AHEAD * 24 })) > 0;

/** Whether a start has come, or is too near to be stopped. */
export const hasStarted = (startsAt: Temporal.Instant, now: Temporal.Instant): boolean =>
  Temporal.Instant.compare(startsAt, now.add(DECIDED_AHEAD)) <= 0;

export const MIN_REASON_LENGTH = 10;
export const MAX_REASON_LENGTH = 500;

/** An admin's reason, trimmed; null when it is too short, too long or holds control characters. */
export function changeReason(raw: unknown): string | null {
  const reason = typeof raw === 'string' ? raw.trim() : '';
  // Characters, as the database counts them.
  const { length } = Array.from(reason);
  const fits = length >= MIN_REASON_LENGTH && length <= MAX_REASON_LENGTH;
  return fits && !/[^\P{C}\n\r\t]/u.test(reason) ? reason : null;
}

export interface MarketCommissionVersion {
  readonly id: Id<'MarketCommissionVersion'>;
  readonly setting: MarketCommissionSetting;
  readonly value: MarketCommissionValue;
  /** Null on the first version of a setting: the value of the Market file, copied. */
  readonly startsAt: Temporal.Instant | null;
  readonly supersedesId: Id<'MarketCommissionVersion'> | null;
  readonly createdAt: Temporal.Instant;
  readonly scheduledBy: Id<'Account'> | null;
  readonly reason: string | null;
  readonly cancelled: {
    readonly at: Temporal.Instant;
    readonly by: Id<'Account'>;
    readonly reason: string;
  } | null;
}

const startOf = ({ startsAt }: { readonly startsAt: Temporal.Instant | null }): number =>
  startsAt === null ? -Infinity : startsAt.epochMilliseconds;

/**
 * The version of one setting in force at an instant and the one that waits, out of its uncancelled
 * versions. No version at all: both null, and the Market file holds.
 */
export function chainAt<V extends { readonly startsAt: Temporal.Instant | null }>(
  live: readonly V[],
  now: Temporal.Instant,
): { readonly current: V | null; readonly next: V | null } {
  const ordered = [...live].sort((a, b) => startOf(a) - startOf(b));
  const started = ordered.filter((version) => startOf(version) <= now.epochMilliseconds);
  // A chain without a first version is damaged: which value holds is never guessed.
  if (ordered.length > 0 && ordered[0]!.startsAt !== null) {
    throw new Error('commission-payouts.market-commission-invalid');
  }
  return { current: started.at(-1) ?? null, next: ordered[started.length] ?? null };
}

/** The lines of the last days that say the same about their commission, added up. */
export interface CommissionedSales {
  /** Whether the seller has a rate of its own now: the general rate does not touch it. */
  readonly ownRate: boolean;
  /** The rate the line would have carried without the lower commission; null: an ordinary line. */
  readonly standardRateBps: number | null;
  /** The category difference in the lines' rate; null: none. A change of the general rate keeps it. */
  readonly categoryDifferenceBps: number | null;
  /** Whether a reward took a part of the commission off. */
  readonly rewarded: boolean;
  readonly lines: number;
  readonly base: bigint;
}

/** Some sales with the commission now and after a change, both worked out on the sum of the bases. */
export interface CommissionSum {
  readonly lines: number;
  readonly base: bigint;
  readonly now: bigint;
  readonly after: bigint;
}

/** What a change would do to the sales of the last days, by how their commission is worked out. */
export interface SalesPreview {
  /** Lines at the general rate; null when the setting does not touch them. */
  readonly standard: CommissionSum | null;
  /** Lines of sellers' exclusive customers. */
  readonly exclusive: CommissionSum;
  /** Lines with a commission reward: left out of the sums, because a reward is a fixed amount. */
  readonly rewarded: { readonly lines: number; readonly base: bigint };
}

const EMPTY: CommissionSum = { lines: 0, base: 0n, now: 0n, after: 0n };

/** The settings that change the commission of a sale; the others have no sales to show. */
export const COMMISSION_SETTINGS = ['general-rate', 'exclusive-customer'] as const;
export type CommissionSetting = (typeof COMMISSION_SETTINGS)[number];

export const touchesSales = (setting: MarketCommissionSetting): setting is CommissionSetting =>
  COMMISSION_SETTINGS.includes(setting as CommissionSetting);

/**
 * The preview of a change. `rule` is the lower commission in force: a change of the general rate moves
 * it too. A change of the rule is worked out as if every exclusive customer had joined after it.
 */
export function previewSales(
  setting: CommissionSetting,
  values: {
    readonly before: MarketCommissionValue;
    readonly after: MarketCommissionValue;
    readonly rule: ExclusiveCommissionRule | null;
  },
  sales: readonly CommissionedSales[],
): SalesPreview {
  const general = setting === 'general-rate';
  const generalOf = (row: CommissionedSales, value: MarketCommissionValue): number =>
    withDifference(fieldOf(value, 'rateBps') ?? 0, row.categoryDifferenceBps);
  const ruleOf = (value: MarketCommissionValue): ExclusiveCommissionRule | null =>
    value !== null && 'reductionBps' in value ? value : null;
  const lowered = (rateBps: number, rule: ExclusiveCommissionRule | null) =>
    rule === null ? rateBps : exclusiveRateBps(rateBps, rule);
  let standard = EMPTY;
  let exclusive = EMPTY;
  let rewarded = { lines: 0, base: 0n };
  const add = (sum: CommissionSum, row: CommissionedSales, now: number, after: number) => ({
    lines: sum.lines + row.lines,
    base: sum.base + row.base,
    now: sum.now + commissionOn(row.base, now),
    after: sum.after + commissionOn(row.base, after),
  });
  for (const row of sales) {
    if (general && row.ownRate) continue;
    if (!general && row.standardRateBps === null) continue;
    if (row.rewarded) {
      rewarded = { lines: rewarded.lines + row.lines, base: rewarded.base + row.base };
    } else if (row.standardRateBps === null) {
      standard = add(standard, row, generalOf(row, values.before), generalOf(row, values.after));
    } else if (general) {
      const [now, after] = [values.before, values.after].map((value) =>
        lowered(generalOf(row, value), values.rule),
      ) as [number, number];
      exclusive = add(exclusive, row, now, after);
    } else {
      const [now, after] = [values.before, values.after].map((value) =>
        lowered(row.standardRateBps!, ruleOf(value)),
      ) as [number, number];
      exclusive = add(exclusive, row, now, after);
    }
  }
  return { standard: general ? standard : null, exclusive, rewarded };
}
