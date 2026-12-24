'use client';

import { useCallback, useEffect, useState } from 'react';
import { useStore } from '../../shell/store-context.tsx';
import type { Money } from '../../storefront/types.ts';
import { call, isRecord, type ApiResult } from '../customer-api.ts';

// The buyer's own level in the buyer club (membership plan v5.2 section 9, build PR 1.3):
// `GET memberships/me/club` through the same-origin relay. The API takes the buyer from the session
// cookie and answers 404 `memberships.club-closed` while the club is off, so nothing of it shows.

export type PlanTone = 'neutral' | 'bronze' | 'silver' | 'gold' | 'brand';

export interface ClubPlan {
  readonly key: string;
  /** By language code. */
  readonly names: Readonly<Record<string, string>>;
  readonly tone: PlanTone;
}

export interface ClubCondition {
  /** `other`: a condition this site has no words for. */
  readonly kind: 'spend' | 'orders' | 'other';
  readonly met: boolean;
  /** Minor units for `spend`, a count for `orders`; null when it is not known. */
  readonly have: number | null;
  readonly need: number | null;
  readonly days: number | null;
  /** The smallest order that counts, in minor units. */
  readonly minOrder: number | null;
}
export interface ClubConditions {
  readonly mode: 'all' | 'any';
  readonly items: readonly (ClubCondition | ClubConditions)[];
}

/** A benefit the site has words for; the API's others are left out. */
export type ClubBenefit =
  | {
      readonly key: 'delivery.free';
      readonly minimum: Money;
      /** The most free deliveries in a month; null for no limit. */
      readonly perMonth: number | null;
    }
  | { readonly key: 'delivery.discount'; readonly rateBps: number; readonly always: boolean }
  | {
      readonly key: 'wallet.member-day';
      readonly rateBps: number;
      /** 0 is Sunday. */
      readonly weekdays: readonly number[];
      readonly perOrder: Money;
    };

export interface Club {
  readonly currency: string;
  readonly plan: ClubPlan;
  /** The last day of the level (`2027-03-14`); null for no end. */
  readonly lastDay: string | null;
  readonly endsSoon: boolean;
  /** The higher level the buyer was on until lately. */
  readonly movedDownFrom: ClubPlan | null;
  readonly next: { readonly plan: ClubPlan; readonly conditions: ClubConditions } | null;
  readonly keep: ClubConditions | null;
  /** The spend that reaches the level the buyer is on, in minor units. */
  readonly planSpend: number | null;
  /** Null when they could not be read. */
  readonly benefits: readonly ClubBenefit[] | null;
}

/** `unknown`: the club is on, but the level could not be worked out. Never shown as a level. */
export type ClubAnswer =
  { readonly state: 'known'; readonly club: Club } | { readonly state: 'unknown' };

const TONES: ReadonlySet<unknown> = new Set(['neutral', 'bronze', 'silver', 'gold', 'brand']);
const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Thrown inside {@link clubOf} for a field the card cannot show. */
class Unreadable extends Error {}
const no = (): never => {
  throw new Unreadable();
};
const orNull = <T>(value: unknown, read: (value: unknown) => T): T | null =>
  value === null ? null : read(value);

/** A whole number the API sends as a decimal string. */
function whole(value: unknown): number {
  const read = typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(read) ? read : no();
}
const count = (value: unknown): number =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : no();
const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : no());
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : no());

function planOf(value: unknown): ClubPlan {
  const { key, names, tone } = record(value);
  if (typeof key !== 'string') return no();
  return {
    key,
    names: Object.fromEntries(
      Object.entries(record(names)).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '',
      ),
    ),
    tone: TONES.has(tone) ? (tone as PlanTone) : 'neutral',
  };
}

function conditionOf(value: unknown): ClubCondition | ClubConditions {
  const item = record(value);
  if ('items' in item) return conditionsOf(item);
  return {
    kind: item.kind === 'spend' || item.kind === 'orders' ? item.kind : 'other',
    met: item.verdict === 'met',
    have: orNull(item.have, whole),
    need: orNull(item.need, whole),
    days: orNull(item.days, count),
    minOrder: orNull(item.minOrder, whole),
  };
}
function conditionsOf(value: unknown): ClubConditions {
  const { mode, items } = record(value);
  if (mode !== 'all' && mode !== 'any') return no();
  return { mode, items: list(items).map(conditionOf) };
}

function money(value: unknown): Money {
  const { amountMinor, currency } = record(value);
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return no();
  return { amount: count(amountMinor), currency };
}

function benefitOf(value: unknown): readonly ClubBenefit[] {
  const { key, value: given } = record(value);
  const fields = record(given);
  if (key === 'delivery.free') {
    const perMonth = fields.perMonth === undefined ? null : orNull(fields.perMonth, count);
    return [{ key, minimum: money(fields.minimum), perMonth }];
  }
  if (key === 'delivery.discount') {
    return [{ key, rateBps: count(fields.rateBps), always: fields.when === 'always' }];
  }
  if (key === 'wallet.member-day') {
    const weekdays = list(fields.weekdays).map((day) => WEEKDAYS.indexOf(day as string));
    if (weekdays.includes(-1)) return no();
    return [{ key, rateBps: count(fields.rateBps), weekdays, perOrder: money(fields.perOrder) }];
  }
  return [];
}

/** The API's answer, or undefined when it is not one the card can show (any field wrong). */
export function clubOf(json: Record<string, unknown>): ClubAnswer | undefined {
  if (json.state === 'unknown') return { state: 'unknown' };
  if (json.state !== 'known') return undefined;
  try {
    const club = record(json.club);
    const { currency, lastDay } = club;
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return undefined;
    if (lastDay !== null && (typeof lastDay !== 'string' || !DAY.test(lastDay))) return undefined;
    return {
      state: 'known',
      club: {
        currency,
        lastDay,
        plan: planOf(club.plan),
        endsSoon: club.endsSoon === true,
        movedDownFrom: orNull(club.movedDownFrom, planOf),
        next: orNull(club.next, (value) => {
          const next = record(value);
          return { plan: planOf(next.plan), conditions: conditionsOf(next.conditions) };
        }),
        keep: orNull(club.keep, conditionsOf),
        planSpend: orNull(club.planSpend, whole),
        benefits: orNull(club.benefits, (value) => list(value).flatMap(benefitOf)),
      },
    };
  } catch (error) {
    if (error instanceof Unreadable) return undefined;
    throw error;
  }
}

/** `GET memberships/me/club`: the signed-in buyer's level. */
export function readMyClub(): Promise<ApiResult<ClubAnswer>> {
  return call('GET', 'memberships/me/club', undefined, clubOf);
}

/** What the account pages know of the club. */
export type ClubState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ok'; readonly club: Club }
  /** The club is on, but the level is not known: say so and offer to try again. */
  | { readonly kind: 'unknown' }
  /** No club for this buyer (off, signed out, the sample store): no trace of it anywhere. */
  | { readonly kind: 'off' }
  /** Not even whether there is a club could be read: only the club's own page may say so. */
  | { readonly kind: 'failed' };

/** One read serves the menu, the account home and the club page for a minute. */
const FRESH_MS = 60_000;
let stored: { readonly at: number; readonly answer: Promise<ClubState> } | null = null;

function stateOf(result: ApiResult<ClubAnswer>): ClubState {
  if (result.kind === 'ok') {
    return result.value.state === 'known'
      ? { kind: 'ok', club: result.value.club }
      : { kind: 'unknown' };
  }
  if (result.kind === 'signed-out') return { kind: 'off' };
  if (result.kind === 'invalid' && result.code === 'memberships.club-closed') {
    return { kind: 'off' };
  }
  return { kind: 'failed' };
}

function readClubState(fresh: boolean): Promise<ClubState> {
  const now = Date.now();
  if (fresh || stored === null || now - stored.at > FRESH_MS) {
    const answer = readMyClub().then(stateOf);
    stored = { at: now, answer };
    // An answer that is no answer is not kept: the next page asks again.
    void answer.then(({ kind }) => {
      if ((kind === 'failed' || kind === 'unknown') && stored?.answer === answer) stored = null;
    });
  }
  return stored.answer;
}

/** Forgets the stored read (sign-out; tests). */
export function forgetClub(): void {
  stored = null;
}

/**
 * The signed-in buyer's club: read live only, forgotten when the buyer signs out. `retry` reads it
 * again; what is on the page stays until the answer comes, with `retrying` meanwhile.
 */
export function useClub(): {
  readonly state: ClubState;
  readonly retry: () => void;
  readonly retrying: boolean;
} {
  const { live, customer } = useStore();
  const signedIn = live && customer !== null;
  const [state, setState] = useState<ClubState>(signedIn ? { kind: 'loading' } : { kind: 'off' });
  const [round, setRound] = useState(0);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    if (!signedIn) {
      if (customer === null) forgetClub();
      setState({ kind: 'off' });
      return;
    }
    let current = true;
    void readClubState(round > 0).then((next) => {
      if (!current) return;
      setState(next);
      setRetrying(false);
    });
    return () => {
      current = false;
    };
  }, [signedIn, customer, round]);
  const retry = useCallback(() => {
    setRetrying(true);
    setRound((n) => n + 1);
  }, []);
  return { state, retry, retrying };
}
