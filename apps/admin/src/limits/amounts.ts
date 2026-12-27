import { decimalsOf, parseAmount, typedAmount } from '../wallet/money.ts';
import type { Limit, LimitUnit } from './types.ts';

// What an admin types for a limit, in the unit it is shown in: money in major units, a rate in
// percent, anything else as a whole number.

/** The digits after the point an admin may type; null: a currency nobody knows. */
export const decimalsFor = (unit: LimitUnit, currency: string): number | null => {
  if (unit === 'money') return decimalsOf(currency);
  return unit === 'bps' ? 2 : 0;
};

/** A percentage has two decimals, as basis points do; any known currency with two would do. */
const TWO_DECIMALS = 'AUD';
const NO_DECIMALS = 'JPY';

const currencyFor = (unit: LimitUnit, currency: string): string => {
  if (unit === 'money') return currency;
  return unit === 'bps' ? TWO_DECIMALS : NO_DECIMALS;
};

/** The stored amount as the admin types it: "50000" cents is "500". */
export const typedLimit = (amount: string, unit: LimitUnit, currency: string): string =>
  typedAmount(amount, currencyFor(unit, currency));

export type LimitAmountProblem = 'required' | 'format' | 'range' | 'unchanged' | 'currency';
export type LimitAmount =
  | { readonly ok: true; readonly amount: string }
  | { readonly ok: false; readonly problem: LimitAmountProblem };

/** What was typed, as the API takes it, inside the hard bounds and other than the one in force. */
export function parseLimit(
  text: string,
  limit: Pick<Limit, 'unit' | 'min' | 'max' | 'amount'>,
  currency: string,
): LimitAmount {
  const parsed = parseAmount(text, currencyFor(limit.unit, currency));
  let amount: string;
  if (parsed.ok) amount = parsed.minor;
  // Zero is a value like any other here, when the limit allows it; a negative number is not.
  else if (parsed.problem === 'zero') {
    if (text.trim().startsWith('-')) return { ok: false, problem: 'range' };
    amount = '0';
  } else return { ok: false, problem: parsed.problem };
  if (BigInt(amount) < BigInt(limit.min) || BigInt(amount) > BigInt(limit.max)) {
    return { ok: false, problem: 'range' };
  }
  return amount === limit.amount ? { ok: false, problem: 'unchanged' } : { ok: true, amount };
}

/** How a change to `amount` takes effect; the server decides the same way and has the last word. */
export type LimitEffect = 'at-once' | 'waits' | 'second-admin';

export function effectOf(
  { waits, secondAdmin, amount: current }: Pick<Limit, 'waits' | 'secondAdmin' | 'amount'>,
  amount: string,
): LimitEffect {
  const raise = BigInt(amount) > BigInt(current);
  const risky = waits === 'any' || waits === (raise ? 'raise' : 'lower');
  if (!risky) return 'at-once';
  return secondAdmin ? 'second-admin' : 'waits';
}

/** Why a reason is refused, counted as the API counts it: an emoji is one character. */
export function limitReasonProblem(
  reason: string,
  min: number,
  max: number,
): 'short' | 'long' | null {
  const { length } = Array.from(reason.trim());
  if (length < min) return 'short';
  return length > max ? 'long' : null;
}
