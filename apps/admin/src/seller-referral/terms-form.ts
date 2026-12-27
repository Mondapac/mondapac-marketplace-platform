import { bpsOf, decimalOf, percentOf } from '../promotions-settings/form.ts';
import { parseAmount } from '../wallet/money.ts';
import {
  LIMITS,
  PARTIES,
  type CommissionReward,
  type Party,
  type RateStart,
  type SellerProgram,
  type SellerTermsDraft,
} from './types.ts';

export interface PartyForm {
  readonly rate: boolean;
  /** The lower commission in percent, as typed ("10", "7.5"). */
  readonly percent: string;
  readonly rateMonths: string;
  /** Empty: no limit. */
  readonly cap: string;
  readonly amount: boolean;
  readonly amountOff: string;
  readonly amountMonths: string;
}
export interface TermsForm {
  readonly open: boolean;
  readonly goal: string;
  readonly goalDays: string;
  readonly yearlyLimit: string;
  readonly start: RateStart;
  readonly referrer: PartyForm;
  readonly shop: PartyForm;
}

type PartyField = 'percent' | 'rateMonths' | 'cap' | 'amountOff' | 'amountMonths';
export type TermsField = 'goal' | 'goalDays' | 'yearlyLimit' | `${Party}.${PartyField}`;
/** The words of a field's problem: a message id below `form.error`. */
export type TermsProblems = Readonly<Partial<Record<TermsField, string>>>;

/** Where a side starts before the first version; amounts of money have no default in any Market. */
const FIRST_SIDE: PartyForm = {
  rate: true,
  percent: '',
  rateMonths: '3',
  cap: '',
  amount: false,
  amountOff: '',
  amountMonths: '12',
};
const sideOf = ({ rate, amount }: CommissionReward, currency: string): PartyForm => ({
  rate: rate !== null,
  percent: rate === null ? '' : percentOf(rate.rateBps),
  rateMonths: String(rate?.months ?? FIRST_SIDE.rateMonths),
  cap: rate?.capMinor == null ? '' : decimalOf(rate.capMinor, currency),
  amount: amount !== null,
  amountOff: amount === null ? '' : decimalOf(amount.amountMinor, currency),
  amountMonths: String(amount?.months ?? FIRST_SIDE.amountMonths),
});

export function termsFormOf({ versions, currency }: SellerProgram): TermsForm {
  const current = versions[0];
  if (current === undefined) {
    return {
      open: true,
      goal: '',
      goalDays: '90',
      yearlyLimit: '10',
      start: 'GOAL',
      referrer: FIRST_SIDE,
      shop: FIRST_SIDE,
    };
  }
  return {
    open: current.open,
    goal: decimalOf(current.goalMinor, currency),
    goalDays: String(current.goalDays),
    yearlyLimit: String(current.yearlyLimit),
    start: current.shopRateStart,
    referrer: sideOf(current.referrer, currency),
    shop: sideOf(current.shop, currency),
  };
}

/** A typed percentage as basis points, zero included (no commission at all), or null. */
const rateOf = (text: string): number | null =>
  /^0{1,3}(\.0{1,2})?$/.test(text.trim()) ? 0 : bpsOf(text);

/** What the form says as the API reads it, or what is wrong with it by field. */
export function readTermsForm(
  form: TermsForm,
  { currency, maxRateBps }: Pick<SellerProgram, 'currency' | 'maxRateBps'>,
):
  | { readonly ok: true; readonly draft: SellerTermsDraft }
  | { readonly ok: false; readonly problems: TermsProblems } {
  const problems: Partial<Record<TermsField, string>> = {};
  const amount = (text: string, field: TermsField): string => {
    const parsed = parseAmount(text, currency);
    if (parsed.ok) return parsed.minor;
    problems[field] = 'amount';
    return '0';
  };
  const whole = (
    text: string,
    field: TermsField,
    [least, most]: readonly [number, number],
    code: string,
  ): number => {
    const typed = text.trim();
    const value = /^[0-9]{1,4}$/.test(typed) ? Number(typed) : -1;
    if (value >= least && value <= most) return value;
    problems[field] = code;
    return least;
  };
  const side = (party: Party): CommissionReward => {
    const one = form[party];
    const bps = rateOf(one.percent);
    if (one.rate && maxRateBps === null) {
      // The normal rate cannot be read: no lower one can be judged, and none is published.
      problems[`${party}.percent`] = 'rate-unavailable';
    } else if (one.rate && (bps === null || bps > (maxRateBps ?? 0))) {
      problems[`${party}.percent`] = 'percent';
    }
    return {
      rate: one.rate
        ? {
            rateBps: bps ?? 0,
            months: whole(one.rateMonths, `${party}.rateMonths`, LIMITS.months, 'months'),
            capMinor: one.cap.trim() === '' ? null : amount(one.cap, `${party}.cap`),
          }
        : null,
      amount: one.amount
        ? {
            amountMinor: amount(one.amountOff, `${party}.amountOff`),
            months: whole(one.amountMonths, `${party}.amountMonths`, LIMITS.months, 'months'),
          }
        : null,
    };
  };
  const draft: SellerTermsDraft = {
    open: form.open,
    goalMinor: amount(form.goal, 'goal'),
    goalDays: whole(form.goalDays, 'goalDays', LIMITS.goalDays, 'goal-days'),
    yearlyLimit: whole(form.yearlyLimit, 'yearlyLimit', LIMITS.yearlyLimit, 'yearly-limit'),
    referrer: side('referrer'),
    shop: side('shop'),
    // Without a lower commission for the new shop there is nothing to start early.
    shopRateStart: form.shop.rate ? form.start : 'GOAL',
  };
  return Object.keys(problems).length === 0 ? { ok: true, draft } : { ok: false, problems };
}

const FIELD_OF: Readonly<Record<string, TermsField>> = {
  goalMinor: 'goal',
  goalDays: 'goalDays',
  yearlyLimit: 'yearlyLimit',
  ...Object.fromEntries(
    PARTIES.flatMap((party): readonly (readonly [string, TermsField])[] => [
      [`${party}.rate.rateBps`, `${party}.percent`],
      [`${party}.rate.months`, `${party}.rateMonths`],
      [`${party}.rate.capMinor`, `${party}.cap`],
      [`${party}.amount.amountMinor`, `${party}.amountOff`],
      [`${party}.amount.months`, `${party}.amountMonths`],
    ]),
  ),
};
/** What the API found wrong, at the field it means. */
export function termsProblemsFromApi(fields: readonly { readonly path: string }[]): TermsProblems {
  const problems: Partial<Record<TermsField, string>> = {};
  for (const { path } of fields) {
    const field = FIELD_OF[path];
    if (field !== undefined) problems[field] = 'value';
  }
  return problems;
}

/** Whether publishing would change nothing of the version published last. */
export const isSameTerms = (form: TermsForm, saved: TermsForm): boolean =>
  JSON.stringify(form) === JSON.stringify(saved);
