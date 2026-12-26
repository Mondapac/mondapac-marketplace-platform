import { money } from '@mondapac/shared-kernel';
import type { Money } from '@mondapac/shared-kernel';
import { at, closedObject, isRecord, problem, type Problems } from './fields';
import type { SiteOfferLine } from './slider-offers';
import type { WireMoney } from './slider-public';

// The discount a sign-up form was written and approved with (guest sign-up PR 3.1). The server keeps
// it beside the form at every save, because a designed picture may have the amount on it and nothing
// can read a picture: the site shows that picture only while the discount is still exactly this one.

/** The first-order discount as it stood at the save: every fact its amount and terms are written from. */
export interface SignUpOfferFacts {
  readonly reward:
    | { readonly kind: 'percent'; readonly bps: number }
    | { readonly kind: 'fixed'; readonly amount: WireMoney };
  readonly cap: WireMoney | null;
  readonly minSpend: WireMoney | null;
}

/** The part of an offer that is read here; both reads of an offer have it. */
export type RewardFacts = Omit<Extract<SiteOfferLine, { readonly kind: 'reward' }>, 'kind'>;

const wire = ({ amount, currency }: Money): WireMoney => ({ amount: amount.toString(), currency });
const wireOrNull = (value: Money | null): WireMoney | null => (value === null ? null : wire(value));

/**
 * The facts to keep of a discount. Null when it is not the plain first-order one: a condition that
 * has no place in the kept facts would change the terms and not be noticed. Nor when it is a
 * percentage without a cap, which the budget may pay only in part.
 */
export function signUpOfferFactsOf(offer: RewardFacts): SignUpOfferFacts | null {
  if (offer.audience !== 'first-order' || offer.returningMinDays !== null) return null;
  if (!offer.oncePerCustomer || offer.limitedAreas || offer.limitedItems) return null;
  const { reward } = offer;
  if (reward.kind === 'percent' && offer.cap === null) return null;
  return {
    reward:
      reward.kind === 'percent'
        ? { kind: 'percent', bps: reward.bps }
        : { kind: 'fixed', amount: wire(reward.amount) },
    cap: wireOrNull(offer.cap),
    minSpend: wireOrNull(offer.minSpend),
  };
}

const moneyOf = ({ amount, currency }: WireMoney): Money => money(BigInt(amount), currency);

/** The kept facts as an offer again, to write the approved words from them. */
export const rewardFactsOf = ({ reward, cap, minSpend }: SignUpOfferFacts): RewardFacts => ({
  reward: reward.kind === 'percent' ? reward : { kind: 'fixed', amount: moneyOf(reward.amount) },
  cap: cap === null ? null : moneyOf(cap),
  minSpend: minSpend === null ? null : moneyOf(minSpend),
  audience: 'first-order',
  returningMinDays: null,
  oncePerCustomer: true,
  limitedAreas: false,
  limitedItems: false,
});

const moneyKey = (value: WireMoney | null): string =>
  value === null ? '-' : `${value.amount} ${value.currency}`;
const keyOf = ({ reward, cap, minSpend }: SignUpOfferFacts): string =>
  [
    reward.kind === 'percent' ? `${reward.bps} bps` : moneyKey(reward.amount),
    moneyKey(cap),
    moneyKey(minSpend),
  ].join('|');

/** Whether the discount of an offer is still the kept one, to the cent. */
export function isSameDiscount(kept: SignUpOfferFacts, offer: RewardFacts): boolean {
  const now = signUpOfferFactsOf(offer);
  return now !== null && keyOf(now) === keyOf(kept);
}

const AMOUNT = /^(?:0|[1-9]\d{0,17})$/u;
const CURRENCY = /^[A-Z]{3}$/u;

function parseMoney(problems: Problems, path: string, value: unknown): WireMoney | null {
  if (!closedObject(problems, path, value, ['amount', 'currency'])) return null;
  const { amount, currency } = value;
  if (typeof amount !== 'string' || !AMOUNT.test(amount)) {
    problem(problems, at(path, 'amount'), 'format');
    return null;
  }
  if (typeof currency !== 'string' || !CURRENCY.test(currency)) {
    problem(problems, at(path, 'currency'), 'format');
    return null;
  }
  return { amount, currency };
}

/** Reads the kept facts of a stored form back; every field must be there. */
export function parseSignUpOfferFacts(
  problems: Problems,
  path: string,
  value: unknown,
): SignUpOfferFacts | null {
  if (!closedObject(problems, path, value, ['reward', 'cap', 'minSpend'])) return null;
  const rewardPath = at(path, 'reward');
  const { reward: raw } = value;
  let reward: SignUpOfferFacts['reward'] | null = null;
  if (isRecord(raw) && raw.kind === 'percent') {
    const { bps } = raw;
    if (typeof bps === 'number' && Number.isInteger(bps) && bps >= 1 && bps <= 10_000) {
      reward = { kind: 'percent', bps };
    }
  } else if (isRecord(raw) && raw.kind === 'fixed') {
    const amount = parseMoney(problems, at(rewardPath, 'amount'), raw.amount);
    if (amount !== null) reward = { kind: 'fixed', amount };
  }
  const before = problems.length;
  const cap = value.cap === null ? null : parseMoney(problems, at(path, 'cap'), value.cap);
  const minSpend =
    value.minSpend === null ? null : parseMoney(problems, at(path, 'minSpend'), value.minSpend);
  if (reward === null) {
    problem(problems, rewardPath, 'format');
    return null;
  }
  return problems.length > before ? null : { reward, cap, minSpend };
}
