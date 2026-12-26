'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../../shell/store-context.tsx';
import type { Money } from '../../storefront/types.ts';
import {
  call,
  callAs,
  knownCsrfToken,
  isRecord,
  readSession,
  type ApiResult,
} from '../customer-api.ts';
import { useSignedOut } from './use-signed-out.ts';

// The buyer's points and the rewards they buy (marketing plan PR 6.4): `GET loyalty/mine` and
// `POST loyalty/redemptions` through the same-origin relay. The API takes the buyer from the session
// cookie, and answers 404 while the program is off. What the points are called is a setting there.

export type Benefit =
  | {
      readonly kind: 'coupon';
      readonly amount: Money;
      readonly minSpend: Money;
      readonly days: number;
    }
  | { readonly kind: 'free-delivery'; readonly minSpend: Money; readonly days: number }
  | { readonly kind: 'credit'; readonly amount: Money }
  /** `plan`: its name by language, or null when the server does not name it to this buyer. */
  | {
      readonly kind: 'plan';
      readonly plan: Readonly<Record<string, string>> | null;
      readonly months: number;
    };

const STANDINGS = [
  'AVAILABLE',
  'NOT_ENOUGH_POINTS',
  'MONTH_LIMIT',
  'YEAR_LIMIT',
  'NOT_AVAILABLE',
] as const;

export interface PointsReward {
  readonly id: string;
  readonly points: number;
  readonly perMonth: number | null;
  readonly perYear: number | null;
  readonly benefit: Benefit;
  readonly standing: (typeof STANDINGS)[number];
}

const REFUSALS = ['STOPPED', 'EMAIL_NOT_VERIFIED', 'ACCOUNT_CHECK', 'NOT_AVAILABLE'] as const;
export type ReturnReason = (typeof REFUSALS)[number];

export interface Redemption {
  readonly id: string;
  /** `HELD`: the points are taken and the reward is being made. */
  readonly state: 'HELD' | 'DONE' | 'RETURNED';
  /** Why the points came back; a reason this page does not know reads as `NOT_AVAILABLE`. */
  readonly refusal: ReturnReason | null;
  readonly points: number;
  readonly benefit: Benefit;
  /** ISO 8601 instant. */
  readonly at: string;
}

const WAY_KINDS = {
  FIRST_ORDER: 'first-order',
  ACCOUNT_COMPLETE: 'account',
  SHOPS_IN_MONTH: 'stores',
  NEW_SHOP: 'new-store',
  NEW_CATEGORY: 'new-category',
} as const;
const WAY_STANDINGS = ['OPEN', 'DONE', 'LIMIT', 'PAUSED'] as const;

/** A way to earn beside a purchase (marketing plan PR 6.5). */
export interface EarnWay {
  readonly kind: (typeof WAY_KINDS)[keyof typeof WAY_KINDS];
  /** What the next one gives: less than usual near the most of a month. */
  readonly points: number;
  /** Times a month, of a new store or category. */
  readonly perMonth: number | null;
  /** The stores to buy from, of the mission that counts them. */
  readonly shops: number | null;
  /** Times this month; of the mission: the stores so far. */
  readonly done: number;
  /** `LIMIT`: the buyer has the most of a month; `PAUSED`: the month's budget is given. */
  readonly standing: (typeof WAY_STANDINGS)[number];
}
export interface MyActivities {
  /** Points the buyer can still get this month from all of them. */
  readonly left: number;
  readonly ways: readonly EarnWay[];
}

export interface MyPoints {
  readonly name: string | null;
  /** Below zero after a refund of points that were used already. */
  readonly available: number;
  readonly pending: number;
  /** Sent with a redemption: the prices the buyer saw. */
  readonly version: number;
  readonly expiryMonths: number | null;
  /** The last day with the usable points, "2027-03-12", once that is near. */
  readonly endsOn: string | null;
  /** That day has passed; the points are taken a little later. */
  readonly endIsOver: boolean;
  /** The cheapest first. */
  readonly rewards: readonly PointsReward[];
  /** Null: none is on. */
  readonly activities: MyActivities | null;
  /** The newest first. */
  readonly redemptions: readonly Redemption[];
}

const CURRENCY = /^[A-Z]{3}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DIGITS = /^[0-9]{1,15}$/;
const BALANCE = /^-?[0-9]{1,15}$/;

const isWhole = (value: unknown): value is number => Number.isSafeInteger(value);
const isAbove0 = (value: unknown): value is number => isWhole(value) && value > 0;
const isLimit = (value: unknown): value is number | null => value === null || isAbove0(value);
const oneOf = <T extends string>(known: readonly T[], value: unknown): T | undefined =>
  known.find((one) => one === value);

type PlanNames = ReadonlyMap<string, Readonly<Record<string, string>>>;

function planNamesOf(value: unknown): PlanNames {
  if (!Array.isArray(value)) return new Map();
  return new Map(
    (value as unknown[]).flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.id !== 'string' || !isRecord(entry.names)) return [];
      const names = Object.entries(entry.names).filter(
        (pair): pair is [string, string] => typeof pair[1] === 'string' && pair[1] !== '',
      );
      return names.length === 0 ? [] : [[entry.id, Object.fromEntries(names)] as const];
    }),
  );
}

/** What a reward gives; undefined for a kind of a newer API or a part that cannot be read. */
function benefitOf(value: unknown, currency: unknown, plans: PlanNames): Benefit | undefined {
  if (!isRecord(value) || typeof currency !== 'string' || !CURRENCY.test(currency)) {
    return undefined;
  }
  const money = (minor: unknown): Money | undefined =>
    typeof minor === 'string' && DIGITS.test(minor)
      ? { amount: Number(minor), currency }
      : undefined;
  const { days, months, planId } = value;
  const amount = money(value.amountMinor);
  const minSpend = money(value.minSpendMinor);
  switch (value.kind) {
    case 'COUPON':
      return amount && minSpend && isAbove0(days)
        ? { kind: 'coupon', amount, minSpend, days }
        : undefined;
    case 'FREE_DELIVERY':
      return minSpend && isAbove0(days) ? { kind: 'free-delivery', minSpend, days } : undefined;
    case 'STORE_CREDIT':
      return amount && { kind: 'credit', amount };
    case 'PLAN':
      return typeof planId === 'string' && isAbove0(months)
        ? { kind: 'plan', plan: plans.get(planId) ?? null, months }
        : undefined;
    default:
      return undefined;
  }
}

function redemptionOf(value: unknown, plans: PlanNames): Redemption | undefined {
  if (!isRecord(value)) return undefined;
  const { id, points, createdAt } = value;
  const state = oneOf(['HELD', 'DONE', 'RETURNED'] as const, value.state);
  const benefit = benefitOf(value.benefit, value.currency, plans);
  if (typeof id !== 'string' || !isAbove0(points) || state === undefined || benefit === undefined) {
    return undefined;
  }
  if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) return undefined;
  const refusal = state === 'RETURNED' ? (oneOf(REFUSALS, value.refusal) ?? 'NOT_AVAILABLE') : null;
  return { id, state, refusal, points, benefit, at: createdAt };
}

/** Null without any; a kind of a newer API is left out. An API before PR 6.5 says nothing of them. */
function activitiesOf(value: unknown): MyActivities | null {
  if (!isRecord(value) || !isWhole(value.left) || !Array.isArray(value.ways)) return null;
  const ways = (value.ways as unknown[]).flatMap((entry): EarnWay[] => {
    if (!isRecord(entry)) return [];
    const { points, perMonth, shops, done } = entry;
    const kind = Object.entries(WAY_KINDS).find(([one]) => one === entry.kind)?.[1];
    const standing = oneOf(WAY_STANDINGS, entry.standing);
    if (kind === undefined || standing === undefined || !isAbove0(points)) return [];
    if (!isLimit(perMonth) || !isLimit(shops) || !isWhole(done) || done < 0) return [];
    if (kind === 'stores' && shops === null) return [];
    return [{ kind, points, perMonth, shops, done, standing }];
  });
  return ways.length === 0 ? null : { left: Math.max(0, value.left), ways };
}

/**
 * The answer of `loyalty/mine`: `none` before the program begins, undefined when the balance cannot be
 * read. A reward that cannot be shown truly is left out, also one of a plan without a name.
 */
export function pointsOf(json: Record<string, unknown>): MyPoints | 'none' | undefined {
  const { name, available, pending, programVersion, currency, expiryMonths, endsOn } = json;
  if (typeof available !== 'string' || !BALANCE.test(available)) return undefined;
  if (typeof pending !== 'string' || !DIGITS.test(pending)) return undefined;
  if (programVersion === null) return 'none';
  if (!isAbove0(programVersion) || !Array.isArray(json.rewards)) return undefined;
  const plans = planNamesOf(json.plans);
  const rewards = (json.rewards as unknown[]).flatMap((entry): PointsReward[] => {
    if (!isRecord(entry)) return [];
    const { id, points, perMonth, perYear } = entry;
    const standing = oneOf(STANDINGS, entry.standing);
    const benefit = benefitOf(entry.benefit, currency, plans);
    if (typeof id !== 'string' || !isAbove0(points) || !standing || !benefit) return [];
    if (!isLimit(perMonth) || !isLimit(perYear)) return [];
    if (benefit.kind === 'plan' && benefit.plan === null) return [];
    return [{ id, points, perMonth, perYear, benefit, standing }];
  });
  const redemptions = Array.isArray(json.redemptions) ? (json.redemptions as unknown[]) : [];
  return {
    name: typeof name === 'string' && name.trim() !== '' ? name.trim() : null,
    available: Number(available),
    pending: Number(pending),
    version: programVersion,
    expiryMonths: isAbove0(expiryMonths) ? expiryMonths : null,
    // An API of before PR 6.7 does not send it.
    endsOn: typeof endsOn === 'string' && DAY.test(endsOn) ? endsOn : null,
    endIsOver: json['endIsOver'] === true,
    rewards,
    activities: activitiesOf(json.activities),
    redemptions: redemptions.flatMap((entry) => redemptionOf(entry, plans) ?? []),
  };
}

export type PointsState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ok'; readonly points: MyPoints }
  /** The program is off or has not begun, or this is the sample store. */
  | { readonly kind: 'off' }
  | { readonly kind: 'failed' };

function stateOf(result: ApiResult<MyPoints | 'none'>): PointsState {
  if (result.kind === 'ok') {
    return result.value === 'none' ? { kind: 'off' } : { kind: 'ok', points: result.value };
  }
  return result.kind === 'invalid' && result.code === 'loyalty.disabled'
    ? { kind: 'off' }
    : { kind: 'failed' };
}

/**
 * The signed-in buyer's points, read each time the page opens. `reload` reads them again; what is on
 * the page stays until the answer comes, and when a reload after a good read fails.
 */
export function useMyPoints(): {
  readonly state: PointsState;
  readonly reload: () => Promise<void>;
} {
  const { live, customer } = useStore();
  const signedIn = live && customer !== null;
  const [state, setState] = useState<PointsState>({ kind: signedIn ? 'loading' : 'off' });
  const isSignedOut = useSignedOut();
  const newest = useRef(0);
  const reload = useCallback(async () => {
    const read = (newest.current += 1);
    const result = await call('GET', 'loyalty/mine', undefined, pointsOf);
    // A later read has the newer balance, whichever answer comes first.
    if (read !== newest.current) return;
    if (isSignedOut(result)) return;
    const next = stateOf(result);
    setState((before) => (next.kind === 'failed' && before.kind === 'ok' ? before : next));
  }, [isSignedOut]);
  useEffect(() => {
    setState({ kind: signedIn ? 'loading' : 'off' });
    if (signedIn) void reload();
  }, [signedIn, reload]);
  return { state, reload };
}

/** Why no points were taken. */
export type RedeemRefusal =
  | 'changed'
  | 'not-enough'
  | 'limit'
  | 'stopped'
  | 'not-available'
  | 'too-many'
  | 'busy'
  | 'other-account'
  | 'signed-out';

export type RedeemAnswer =
  | { readonly kind: 'taken'; readonly id: string; readonly state: Redemption['state'] }
  | { readonly kind: 'refused'; readonly reason: RedeemRefusal }
  /** No answer: the points may be taken. The same key asks again without taking them twice. */
  | { readonly kind: 'unknown' };

const REFUSED: Readonly<Record<string, RedeemRefusal>> = {
  'loyalty.program-changed': 'changed',
  'loyalty.not-enough-points': 'not-enough',
  'loyalty.limit-reached': 'limit',
  'loyalty.redemption-stopped': 'stopped',
  'request.csrf': 'other-account',
};

/** The part of a redemption that says how it goes. */
interface Progress {
  readonly id: string;
  readonly state: Redemption['state'];
  readonly refusal: ReturnReason | null;
}

const progressOf = (json: Record<string, unknown>): Progress | undefined => {
  const state = oneOf(['HELD', 'DONE', 'RETURNED'] as const, json.state);
  if (typeof json.id !== 'string' || state === undefined) return undefined;
  const refusal = state === 'RETURNED' ? (oneOf(REFUSALS, json.refusal) ?? 'NOT_AVAILABLE') : null;
  return { id: json.id, state, refusal };
};

/**
 * Takes the points of a reward, once for one `requestKey`, and only from the account the page shows
 * (`email`): another one may have signed in on this browser meanwhile. The session is read first, and the
 * request goes with that session's token and is never sent a second time with a newer one.
 */
export async function redeem(
  email: string,
  reward: Pick<PointsReward, 'id'>,
  version: number,
  requestKey: string,
): Promise<RedeemAnswer> {
  const session = await readSession();
  if (session.kind === 'signed-out') return { kind: 'refused', reason: 'signed-out' };
  const token = session.kind === 'ok' ? knownCsrfToken() : null;
  if (session.kind !== 'ok' || token === null) return { kind: 'unknown' };
  if (session.value.email !== email) return { kind: 'refused', reason: 'other-account' };
  const result = await callAs(
    token,
    'POST',
    'loyalty/redemptions',
    { rewardId: reward.id, programVersion: version, requestKey },
    progressOf,
  );
  switch (result.kind) {
    case 'ok':
      return { kind: 'taken', id: result.value.id, state: result.value.state };
    case 'signed-out':
      return { kind: 'refused', reason: 'signed-out' };
    case 'throttled':
      return { kind: 'refused', reason: result.code === undefined ? 'busy' : 'too-many' };
    case 'invalid':
      return { kind: 'refused', reason: REFUSED[result.code] ?? 'not-available' };
    default:
      return { kind: 'unknown' };
  }
}

/** The waits before each look at a reward that is being made: about half a minute in all. */
const LOOKS_MS = [700, 1000, 1500, 2000, 3000, 4000, 6000, 8000];

/** Looks until the reward is made or the points are back; null when that takes longer. */
export async function outcomeOf(
  id: string,
  isStopped: () => boolean,
  looks: readonly number[] = LOOKS_MS,
): Promise<Progress | null> {
  for (const wait of looks) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (isStopped()) return null;
    const result = await call('GET', `loyalty/redemptions/${id}`, undefined, progressOf);
    if (result.kind === 'signed-out') return null;
    if (result.kind === 'ok' && result.value.state !== 'HELD') return result.value;
  }
  return null;
}
