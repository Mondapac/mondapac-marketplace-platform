import type { Money } from '../storefront/types.ts';

// What an invite of a friend gives (marketing plan PR 3.4), as the API's three answers write it. Read
// by the server (the invite link's page) and by the browser (the account). Every number is the API's.

/** The Market's codes are twelve such characters today; the API has the last word. */
export const FRIEND_CODE_SHAPE = /^[A-Za-z0-9]{4,64}$/;

/** What one side gets: store credit, a coupon, or both. */
export interface InviteReward {
  readonly total: Money;
  readonly credit: Money | null;
  readonly coupon: {
    readonly amount: Money;
    /** Days the coupon is good for; null for as long as its promotion. */
    readonly days: number | null;
    /** The least an order needs for the coupon; null for any order. */
    readonly minSpend: Money | null;
  } | null;
}

/** What the friend gets, and what it takes. */
export interface FriendOffer {
  readonly reward: InviteReward;
  /** The least the first order must keep, in goods of one store; null for any order. */
  readonly minOrder: Money | null;
  /** The days after joining in which that order must be delivered. */
  readonly days: number;
}

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A whole number above zero, else undefined. */
export const daysOf = (value: unknown): number | undefined =>
  Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : undefined;

/** Minor units sent as digits; undefined for anything else. */
export function amountOf(value: unknown, currency: unknown): Money | undefined {
  return typeof value === 'string' &&
    /^\d{1,15}$/.test(value) &&
    typeof currency === 'string' &&
    /^[A-Z]{3}$/.test(currency)
    ? { amount: Number(value), currency }
    : undefined;
}

/** One side's reward; undefined when a part of it cannot be read: no half of a promise is shown. */
export function rewardOf(
  total: unknown,
  side: unknown,
  currency: unknown,
): InviteReward | undefined {
  const all = amountOf(total, currency);
  if (all === undefined || all.amount === 0 || !isFields(side)) return undefined;
  const { creditMinor, couponMinor, couponDays, couponMinSpendMinor } = side;
  const credit = creditMinor === null ? null : amountOf(creditMinor, currency);
  if (credit === undefined) return undefined;
  if (couponMinor === null)
    return credit === null ? undefined : { total: all, credit, coupon: null };
  const amount = amountOf(couponMinor, currency);
  const days = couponDays === null ? null : daysOf(couponDays);
  const minSpend = couponMinSpendMinor === null ? null : amountOf(couponMinSpendMinor, currency);
  if (amount === undefined || days === undefined || minSpend === undefined) return undefined;
  return { total: all, credit, coupon: { amount, days, minSpend } };
}

/** The order an invite asks for; undefined when it cannot be read. */
export function minOrderOf(value: unknown, currency: unknown): Money | null | undefined {
  const amount = amountOf(value, currency);
  return amount?.amount === 0 ? null : amount;
}

/** `GET promotions/referral-offer`; undefined when it is not one the page can show. */
export function friendOfferOf(json: unknown): FriendOffer | undefined {
  if (!isFields(json)) return undefined;
  const reward = rewardOf(json.refereeRewardMinor, json.referee, json.currency);
  const minOrder = minOrderOf(json.minFirstOrderMinor, json.currency);
  const days = daysOf(json.qualifyWithinDays);
  return reward === undefined || minOrder === undefined || days === undefined
    ? undefined
    : { reward, minOrder, days };
}
