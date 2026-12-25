import { decimalOf, percentOf } from '../promotions-settings/form.ts';
import { isMore, parseAmount } from '../wallet/money.ts';
import type {
  FieldIssue,
  PointsProgram,
  ProgramDraft,
  ProgramVersion,
  RateRow,
  Reward,
  RewardKind,
} from './types.ts';

// The next version as an admin types it. A problem is named by the path the API uses for the same
// field ("rates.0.base"), so what the page finds and what the API finds are shown alike.

export const MAX_RANGES = 20;
export const MAX_REWARDS = 30;
const MAX_RATE = 1000;
export const MAX_LIFE_MONTHS = 60;

export interface RangeForm {
  /** Stays with the row while others come and go. */
  readonly key: number;
  /** Empty for the first range, which starts at any amount. */
  readonly from: string;
  readonly on: boolean;
  readonly base: string;
  /** By plan id; empty: the base rate. */
  readonly plans: Readonly<Record<string, string>>;
  /** Rates of plans that were retired: their members may still have them, so they go along. */
  readonly retired: Readonly<Record<string, number>>;
}
export interface RewardItem {
  readonly key: number;
  readonly reward: Reward;
}
export interface PointsForm {
  readonly ranges: readonly RangeForm[];
  readonly rewards: readonly RewardItem[];
  readonly expiryMonths: string;
}
/** A problem's code by the path of its field. */
export type Problems = Readonly<Record<string, string>>;

/** A new range starts with the rates of the last one: left alone it changes nothing for any plan. */
export function withNewRange(ranges: readonly RangeForm[]): readonly RangeForm[] {
  const last = ranges.at(-1);
  return last === undefined
    ? ranges
    : [...ranges, { ...last, key: nextKey(ranges), from: '', on: true }];
}

/** The ranges by amount, once every amount can be read; the same list when they are in order. */
export function inOrder(ranges: readonly RangeForm[], currency: string): readonly RangeForm[] {
  const [first, ...rest] = ranges;
  const amounts = new Map<RangeForm, bigint>();
  for (const range of rest) {
    const parsed = parseAmount(range.from, currency);
    if (!parsed.ok) return ranges;
    amounts.set(range, BigInt(parsed.minor));
  }
  const sorted = rest.toSorted((a, b) => Number((amounts.get(a) ?? 0n) - (amounts.get(b) ?? 0n)));
  return first === undefined || sorted.every((one, at) => one === rest[at])
    ? ranges
    : [first, ...sorted];
}

/** The key of a new row or reward. */
export const nextKey = (all: readonly { readonly key: number }[]): number =>
  Math.max(0, ...all.map(({ key }) => key)) + 1;

const isPlan = ({ plans }: Pick<PointsProgram, 'plans'>, id: string) =>
  plans.some((plan) => plan.id === id);

export function pointsFormOf(
  program: Pick<PointsProgram, 'plans' | 'currency'>,
  version: ProgramVersion | null,
): PointsForm {
  if (version === null) {
    return {
      ranges: [{ key: 0, from: '', on: true, base: '1', plans: {}, retired: {} }],
      rewards: [],
      expiryMonths: '12',
    };
  }
  return {
    ranges: version.rates.map(({ fromMinor, on, base, plans }, key) => {
      const rates = Object.entries(plans);
      return {
        key,
        from: key === 0 ? '' : decimalOf(fromMinor, program.currency),
        on,
        base: rateText(base),
        plans: Object.fromEntries(
          rates.filter(([id]) => isPlan(program, id)).map(([id, rate]) => [id, rateText(rate)]),
        ),
        retired: Object.fromEntries(rates.filter(([id]) => !isPlan(program, id))),
      };
    }),
    rewards: version.rewards.map((reward, key) => ({ key, reward })),
    expiryMonths: String(version.expiryMonths),
  };
}

/** 150 as "1.5": the points of one major unit. */
export const rateText = (rate: number): string => percentOf(rate);

function rateOf(text: string): number | null {
  const typed = text.trim();
  if (!/^[0-9]{1,2}(\.[0-9]{1,2})?$/.test(typed)) return null;
  const [whole = '0', fraction = ''] = typed.split('.');
  const rate = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return rate <= MAX_RATE ? rate : null;
}

export function wholeOf(text: string, least: number, most: number): number | null {
  const typed = text.trim();
  if (!/^[0-9]{1,7}$/.test(typed)) return null;
  const value = Number(typed);
  return value >= least && value <= most ? value : null;
}

/** An amount that may be nothing at all: empty or zero. */
export function amountOrZero(text: string, currency: string): string | null {
  if (/^0*([.]0*)?$/.test(text.trim())) return '0';
  const parsed = parseAmount(text, currency);
  return parsed.ok ? parsed.minor : null;
}

/** What the form says as the API reads it, or what is wrong with it. */
export function readPointsForm(
  form: PointsForm,
  currency: string,
):
  | { readonly ok: true; readonly draft: ProgramDraft }
  | { readonly ok: false; readonly problems: Problems } {
  const problems: Record<string, string> = {};
  let above = '0';
  const rates = form.ranges.map((range, index): RateRow => {
    const path = `rates.${index}`;
    const rate = (text: string, at: string): number => {
      const value = rateOf(text);
      if (value === null) problems[`${path}.${at}`] = 'rate';
      return value ?? 0;
    };
    let fromMinor = '0';
    if (index > 0) {
      const parsed = parseAmount(range.from, currency);
      if (!parsed.ok) problems[`${path}.fromMinor`] = 'amount';
      else if (!isMore(parsed.minor, above)) problems[`${path}.fromMinor`] = 'order';
      else fromMinor = above = parsed.minor;
    }
    return {
      fromMinor,
      on: index === 0 || range.on,
      base: rate(range.base, 'base'),
      plans: {
        ...range.retired,
        ...Object.fromEntries(
          Object.entries(range.plans)
            .filter(([, text]) => text.trim() !== '')
            .map(([id, text]) => [id, rate(text, `plans.${id}`)]),
        ),
      },
    };
  });
  const expiryMonths = wholeOf(form.expiryMonths, 1, MAX_LIFE_MONTHS);
  if (expiryMonths === null) problems.expiryMonths = 'life';
  if (Object.keys(problems).length > 0) return { ok: false, problems };
  return {
    ok: true,
    draft: {
      rates,
      rewards: form.rewards.map(({ reward }) => reward),
      expiryMonths: expiryMonths ?? 1,
    },
  };
}

/** Problems by path; the first one of a field is shown. */
export function problemsOf(fields: readonly FieldIssue[]): Problems {
  const problems: Record<string, string> = {};
  for (const { path, code } of fields) problems[path] ??= code;
  return problems;
}

/** Without the problems of a part: "rates" also takes "rates.0.base" away. */
export const withoutProblems = (problems: Problems, part: string): Problems =>
  Object.fromEntries(
    Object.entries(problems).filter(([path]) => path !== part && !path.startsWith(`${part}.`)),
  );

export const isSameForm = (left: PointsForm, right: PointsForm): boolean =>
  JSON.stringify(inPlanOrder(left)) === JSON.stringify(inPlanOrder(right));

/** A rate that was cleared and typed again is at the end of its row's plans. */
const inPlanOrder = (form: PointsForm): PointsForm => ({
  ...form,
  ranges: form.ranges.map((range) => ({
    ...range,
    plans: Object.fromEntries(Object.entries(range.plans).toSorted(([a], [b]) => (a < b ? -1 : 1))),
  })),
});

/** One reward as its dialog holds it. */
export interface RewardForm {
  readonly kind: RewardKind;
  readonly points: string;
  readonly amount: string;
  readonly minSpend: string;
  readonly days: string;
  readonly planId: string;
  readonly months: string;
  /** Empty: as many as the plan has. */
  readonly deliveries: string;
  readonly perMonth: string;
  readonly perYear: string;
}

export function rewardFormOf(reward: Reward | null, currency: string): RewardForm {
  const text = (value: number | null | undefined) => (value == null ? '' : String(value));
  const money = (minor: string | undefined) =>
    minor === undefined || minor === '0' ? '' : decimalOf(minor, currency);
  return {
    kind: reward?.kind ?? 'COUPON',
    points: text(reward?.points),
    amount: money(reward?.amountMinor),
    minSpend: money(reward?.minSpendMinor),
    days: text(reward?.days ?? 30),
    planId: reward?.planId ?? '',
    months: text(reward?.months ?? 1),
    deliveries: text(reward?.freeDeliveriesPerMonth),
    perMonth: text(reward?.perMonth),
    perYear: text(reward?.perYear),
  };
}

type RewardLimits = Pick<
  PointsProgram['limits'],
  'maxRewardMinor' | 'minDeliveryPoints' | 'minPlanMonthPoints'
>;

/** The fewest points this reward may cost: a free delivery or a plan month has no price to check. */
export const leastPoints = (kind: RewardKind, months: number, limits: RewardLimits): number =>
  kind === 'FREE_DELIVERY'
    ? limits.minDeliveryPoints
    : kind === 'PLAN'
      ? limits.minPlanMonthPoints * months
      : 1;

/** The reward of the dialog, or what is wrong with it by the API's field name. */
export function readRewardForm(
  form: RewardForm,
  before: Reward | null,
  { currency, limits }: { readonly currency: string; readonly limits: RewardLimits },
):
  | { readonly ok: true; readonly reward: Reward }
  | { readonly ok: false; readonly problems: Problems } {
  const problems: Record<string, string> = {};
  const whole = (text: string, field: string, least: number, most: number, code = field) => {
    const value = wholeOf(text, least, most);
    if (value === null) problems[field] = code;
    return value ?? least;
  };
  const times = (text: string, field: string) =>
    text.trim() === '' ? null : whole(text, field, 1, 100, 'times');
  const amount = () => {
    const parsed = parseAmount(form.amount, currency);
    if (!parsed.ok) problems.amountMinor = 'amount';
    else if (isMore(parsed.minor, limits.maxRewardMinor)) problems.amountMinor = 'too-much';
    return parsed.ok ? parsed.minor : '0';
  };
  const minSpend = () => {
    const minor = amountOrZero(form.minSpend, currency);
    if (minor === null) problems.minSpendMinor = 'amount';
    return minor ?? '0';
  };
  const benefit = (): Partial<Reward> => {
    switch (form.kind) {
      case 'COUPON': {
        const [amountMinor, minSpendMinor] = [amount(), minSpend()];
        if (problems.minSpendMinor === undefined && isMore(amountMinor, minSpendMinor)) {
          problems.minSpendMinor = 'below-amount';
        }
        return { amountMinor, minSpendMinor, days: whole(form.days, 'days', 1, 365) };
      }
      case 'FREE_DELIVERY':
        return { minSpendMinor: minSpend(), days: whole(form.days, 'days', 1, 365) };
      case 'STORE_CREDIT':
        return { amountMinor: amount() };
      case 'PLAN':
        if (form.planId === '') problems.planId = 'choose';
        return {
          planId: form.planId,
          months: whole(form.months, 'months', 1, 12),
          freeDeliveriesPerMonth:
            form.deliveries.trim() === ''
              ? null
              : whole(form.deliveries, 'freeDeliveriesPerMonth', 0, 100, 'deliveries'),
        };
    }
  };
  const gives = benefit();
  const points = whole(form.points, 'points', 1, 1_000_000);
  const on = before?.on ?? true;
  if (
    on &&
    problems.points === undefined &&
    points < leastPoints(form.kind, gives.months ?? 1, limits)
  ) {
    problems.points = 'too-few';
  }
  const reward: Reward = {
    id: before?.id ?? null,
    kind: form.kind,
    on,
    points,
    perMonth: times(form.perMonth, 'perMonth'),
    perYear: times(form.perYear, 'perYear'),
    ...gives,
  };
  return Object.keys(problems).length === 0 ? { ok: true, reward } : { ok: false, problems };
}

/** What an order earns, and what those points are worth with the best money reward. */
export function tryOrder(
  draft: ProgramDraft,
  amountMinor: string,
  planId: string | null,
  exponent: number,
): { readonly points: string; readonly worthMinor: string | null } {
  const amount = BigInt(amountMinor);
  const row = draft.rates.filter(({ on, fromMinor }) => on && BigInt(fromMinor) <= amount).at(-1);
  const rate = row === undefined ? 0 : ((planId === null ? null : row.plans[planId]) ?? row.base);
  const points = (amount * BigInt(rate)) / (100n * 10n ** BigInt(exponent));
  const best = draft.rewards
    .filter(({ on, amountMinor: money }) => on && money !== undefined)
    .map((one) => ({ money: BigInt(one.amountMinor ?? '0'), points: BigInt(one.points) }))
    .reduce<{ money: bigint; points: bigint } | null>(
      (top, one) => (top === null || one.money * top.points > top.money * one.points ? one : top),
      null,
    );
  return {
    points: String(points),
    worthMinor: best === null ? null : String((points * best.money) / best.points),
  };
}
