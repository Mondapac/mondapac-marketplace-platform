import { decimalOf } from '../promotions-settings/form.ts';
import { isMore, parseAmount, sumMinor } from '../wallet/money.ts';
import {
  SIDES,
  type Program,
  type RewardTerms,
  type Side,
  type Terms,
  type TermsDraft,
} from './types.ts';

export interface SideForm {
  readonly credit: boolean;
  readonly creditAmount: string;
  readonly coupon: boolean;
  readonly promotionId: string;
  readonly couponAmount: string;
  /** Empty: as long as its promotion. */
  readonly couponDays: string;
  readonly points: boolean;
  readonly pointsCount: string;
}
export interface ProgramForm {
  readonly testMode: boolean;
  /** Empty: any amount. */
  readonly minFirstOrder: string;
  readonly days: string;
  readonly maxFriends: string;
  readonly budget: string;
  readonly referrer: SideForm;
  readonly referee: SideForm;
}

type SideField = 'credit' | 'promotion' | 'couponAmount' | 'couponDays' | 'points';
export type ProgramField =
  'minFirstOrder' | 'days' | 'maxFriends' | 'budget' | Side | `${Side}.${SideField}`;
/** The words of a field's problem: a message id below `form.error`. */
export type ProgramProblems = Readonly<Partial<Record<ProgramField, string>>>;

const COUPON_DAYS_MAX = 365;
const POINTS_MAX = 1_000_000;

const EMPTY_SIDE: SideForm = {
  credit: false,
  creditAmount: '',
  coupon: false,
  promotionId: '',
  couponAmount: '',
  couponDays: '',
  points: false,
  pointsCount: '',
};
const sideOf = ({ creditMinor, coupon, points }: RewardTerms, currency: string): SideForm => ({
  credit: creditMinor !== null,
  creditAmount: creditMinor === null ? '' : decimalOf(creditMinor, currency),
  coupon: coupon !== null,
  promotionId: coupon?.promotionId ?? '',
  couponAmount: coupon === null ? '' : decimalOf(coupon.amountMinor, currency),
  couponDays: coupon?.days == null ? '' : String(coupon.days),
  points: points !== null,
  pointsCount: points === null ? '' : String(points),
});

/** The form as published last; before the first version it starts at the Market's own limits. */
export function programFormOf({ current, currency, limits, testModeOnly }: Program): ProgramForm {
  if (current === null) {
    return {
      testMode: testModeOnly,
      minFirstOrder: '',
      days: String(limits.qualifyWithinDays),
      maxFriends: String(limits.maxRewardedPerReferrer),
      budget: '',
      referrer: { ...EMPTY_SIDE, credit: true },
      referee: { ...EMPTY_SIDE, credit: true },
    };
  }
  return {
    testMode: current.testMode,
    minFirstOrder:
      current.minFirstOrderMinor === '0' ? '' : decimalOf(current.minFirstOrderMinor, currency),
    days: String(current.qualifyWithinDays),
    maxFriends: String(current.maxRewardedPerReferrer),
    budget: decimalOf(current.monthlyBudgetMinor, currency),
    referrer: sideOf(current.referrer, currency),
    referee: sideOf(current.referee, currency),
  };
}

const wholeOf = (text: string, most: number): number | null => {
  const typed = text.trim();
  const value = /^[0-9]{1,7}$/.test(typed) ? Number(typed) : 0;
  return value >= 1 && value <= most ? value : null;
};

/** What the form says as the API reads it, or what is wrong with it by field. */
export function readProgramForm(
  form: ProgramForm,
  { currency, limits }: Pick<Program, 'currency' | 'limits'>,
  enabled: boolean,
):
  | { readonly ok: true; readonly draft: TermsDraft }
  | { readonly ok: false; readonly problems: ProgramProblems } {
  const problems: Partial<Record<ProgramField, string>> = {};
  const amount = (text: string, field: ProgramField): string => {
    const parsed = parseAmount(text, currency);
    if (parsed.ok) return parsed.minor;
    problems[field] = 'amount';
    return '0';
  };
  const whole = (text: string, field: ProgramField, most: number, code: string): number => {
    const value = wholeOf(text, most);
    if (value === null) problems[field] = code;
    return value ?? 1;
  };
  const side = (name: Side): RewardTerms => {
    const one = form[name];
    const before = Object.keys(problems).length;
    const reward: RewardTerms = {
      creditMinor: one.credit ? amount(one.creditAmount, `${name}.credit`) : null,
      coupon: one.coupon
        ? {
            promotionId: one.promotionId,
            amountMinor: amount(one.couponAmount, `${name}.couponAmount`),
            days:
              one.couponDays.trim() === ''
                ? null
                : whole(one.couponDays, `${name}.couponDays`, COUPON_DAYS_MAX, 'coupon-days'),
          }
        : null,
      points: one.points ? whole(one.pointsCount, `${name}.points`, POINTS_MAX, 'points') : null,
    };
    if (one.coupon && one.promotionId === '') problems[`${name}.promotion`] = 'promotion';
    if (!one.credit && !one.coupon && !one.points) problems[name] = 'no-reward';
    else if (
      Object.keys(problems).length === before &&
      isMore(valueOf(reward), limits.maxRewardMinor)
    ) {
      problems[name] = 'reward-too-much';
    }
    return reward;
  };
  const least = form.minFirstOrder.trim();
  const draft: TermsDraft = {
    enabled,
    testMode: form.testMode,
    minFirstOrderMinor: /^0*([.]0*)?$/.test(least) ? '0' : amount(least, 'minFirstOrder'),
    qualifyWithinDays: whole(form.days, 'days', limits.qualifyWithinDays, 'days'),
    maxRewardedPerReferrer: whole(
      form.maxFriends,
      'maxFriends',
      limits.maxRewardedPerReferrer,
      'friends',
    ),
    monthlyBudgetMinor: amount(form.budget, 'budget'),
    referrer: side('referrer'),
    referee: side('referee'),
  };
  if (
    Object.keys(problems).length === 0 &&
    isMore(sumMinor(valueOf(draft.referrer), valueOf(draft.referee)), draft.monthlyBudgetMinor)
  ) {
    problems.budget = 'budget-below-one';
  }
  return Object.keys(problems).length === 0 ? { ok: true, draft } : { ok: false, problems };
}

/** The money of a side's reward. What its points are worth only the API knows: its check has the last word. */
const valueOf = ({ creditMinor, coupon }: RewardTerms): string =>
  sumMinor(creditMinor ?? '0', coupon?.amountMinor ?? '0');

const FIELD_OF: Readonly<Record<string, ProgramField>> = {
  minFirstOrderMinor: 'minFirstOrder',
  qualifyWithinDays: 'days',
  maxRewardedPerReferrer: 'maxFriends',
  monthlyBudgetMinor: 'budget',
  ...Object.fromEntries(
    SIDES.flatMap((side): readonly (readonly [string, ProgramField])[] => [
      [side, side],
      [`${side}.creditMinor`, `${side}.credit`],
      [`${side}.coupon.promotionId`, `${side}.promotion`],
      [`${side}.coupon.amountMinor`, `${side}.couponAmount`],
      [`${side}.coupon.days`, `${side}.couponDays`],
      [`${side}.points`, `${side}.points`],
    ]),
  ),
};
/** What only the API can know about a field, by its code. */
const WORDS: Readonly<Record<string, string>> = {
  'promotion:not-found': 'promotion-gone',
  'promotion:not-fixed': 'promotion-gone',
  'promotion:not-available': 'promotion-gone',
  'promotion:test-mode': 'promotion-test',
  'promotion:used-up': 'promotion-used-up',
  'promotion:uses-per-customer': 'promotion-uses',
  'couponAmount:too-much': 'coupon-too-much',
  'points:no-price': 'points-no-price',
  'points:not-open': 'points-not-open',
  'referrer:too-much': 'reward-too-much',
  'referee:too-much': 'reward-too-much',
  'budget:below-one-reward': 'budget-below-one',
};
export function programProblemsFromApi(
  fields: readonly { readonly path: string; readonly code: string }[],
): ProgramProblems {
  const problems: Partial<Record<ProgramField, string>> = {};
  for (const { path, code } of fields) {
    const field = FIELD_OF[path];
    if (field !== undefined) {
      problems[field] ??= WORDS[`${field.split('.').at(-1)}:${code}`] ?? 'value';
    }
  }
  return problems;
}

/** Whether publishing would change anything of the version published last. */
export const isSameProgram = (form: ProgramForm, saved: ProgramForm): boolean =>
  JSON.stringify(form) === JSON.stringify(saved);

/** The program becomes real: friends who joined the test stay a test and are paid nothing. */
export const leavesTestMode = (current: Terms | null, draft: TermsDraft): boolean =>
  current?.testMode === true && !draft.testMode;
