'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../../shell/store-context.tsx';
import type { Money } from '../../storefront/types.ts';
import { call, isRecord, type ApiResult } from '../customer-api.ts';

// What the buyer saved and their history of rewards (marketing plan PR 3.9): `GET orders/savings` and
// `GET promotions/rewards/history` through the same-origin relay. Every number, the sum of the savings
// too, is the server's.

/** What the buyer saved in one calendar year of the Market. */
export interface Savings {
  readonly year: number;
  readonly discount: Money;
  readonly delivery: Money;
  readonly credit: Money;
  readonly total: Money;
}

export const REWARD_KINDS = [
  'coupon-used',
  'credit-added',
  'credit-from-cashback',
  'credit-from-invite',
  'credit-from-refund',
  'credit-used',
  'credit-returned',
  'credit-expired',
  'credit-taken-back',
] as const;
export type RewardKind = (typeof REWARD_KINDS)[number];

export interface RewardEvent {
  readonly id: string;
  readonly kind: RewardKind;
  /** ISO 8601 instant. */
  readonly at: string;
  /** Negative for what was used or lost. */
  readonly amount: Money;
  /** One of the buyer's own orders; null for none. */
  readonly orderId: string | null;
}

export interface HistoryPage {
  /** Newest first. */
  readonly events: readonly RewardEvent[];
  /** Asks for the next page; null on the last one. */
  readonly nextCursor: string | null;
}

const CURRENCY = /^[A-Z]{3}$/;
const MINOR = /^-?[0-9]{1,15}$/;
const KINDS: ReadonlySet<unknown> = new Set(REWARD_KINDS);

const moneyOf = (value: unknown, currency: unknown): Money | undefined =>
  typeof value === 'string' &&
  MINOR.test(value) &&
  typeof currency === 'string' &&
  CURRENCY.test(currency)
    ? { amount: Number(value), currency }
    : undefined;

/** The savings, or undefined when a part cannot be read: a sum with a hole in it is not shown. */
export function savingsOf(json: Record<string, unknown>): Savings | undefined {
  const { year, currency } = json;
  const discount = moneyOf(json.discountMinor, currency);
  const delivery = moneyOf(json.deliveryMinor, currency);
  const credit = moneyOf(json.creditMinor, currency);
  const total = moneyOf(json.totalMinor, currency);
  return typeof year === 'number' && discount && delivery && credit && total
    ? { year, discount, delivery, credit, total }
    : undefined;
}

/** A page of the history. A row that cannot be shown truly (a kind of a newer API) is left out. */
export function historyOf(json: Record<string, unknown>): HistoryPage | undefined {
  const { items, currency, nextCursor } = json;
  if (!Array.isArray(items) || (nextCursor !== null && typeof nextCursor !== 'string')) {
    return undefined;
  }
  const events = (items as unknown[]).flatMap((entry): RewardEvent[] => {
    if (!isRecord(entry) || !KINDS.has(entry.kind)) return [];
    const { id, at, orderId } = entry;
    const amount = moneyOf(entry.amountMinor, currency);
    if (typeof id !== 'string' || amount === undefined) return [];
    if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return [];
    return [
      {
        id,
        kind: entry.kind as RewardKind,
        at,
        amount,
        orderId: typeof orderId === 'string' ? orderId : null,
      },
    ];
  });
  return { events, nextCursor };
}

const readSavings = (): Promise<ApiResult<Savings>> =>
  call('GET', 'orders/savings', undefined, savingsOf);

const readHistory = (limit: number, cursor: string | null): Promise<ApiResult<HistoryPage>> =>
  call(
    'GET',
    `promotions/rewards/history?limit=${limit}${
      cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`
    }`,
    undefined,
    historyOf,
  );

export type ReadState<T> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ok'; readonly value: T }
  /** The sample store: there is nobody's to read. */
  | { readonly kind: 'off' }
  | { readonly kind: 'failed' };

const stateOf = <T>(result: ApiResult<T>): ReadState<T> =>
  result.kind === 'ok' ? { kind: 'ok', value: result.value } : { kind: 'failed' };

/**
 * A session that ended while the page was open: the store forgets its buyer, so the page asks for the
 * log-in, because trying again would fail again. The page keeps waiting until then.
 */
function useSignedOut() {
  const { setCustomer } = useStore();
  return useCallback(
    (result: ApiResult<unknown>): boolean => {
      if (result.kind !== 'signed-out') return false;
      setCustomer(null);
      return true;
    },
    [setCustomer],
  );
}

/** What the buyer saved this year, read each time the page opens. */
export function useSavings() {
  const { live, customer } = useStore();
  const signedIn = live && customer !== null;
  const [state, setState] = useState<ReadState<Savings>>({ kind: signedIn ? 'loading' : 'off' });
  const isSignedOut = useSignedOut();
  const reload = useCallback(async () => {
    const result = await readSavings();
    if (!isSignedOut(result)) setState(stateOf(result));
  }, [isSignedOut]);
  useEffect(() => {
    setState({ kind: signedIn ? 'loading' : 'off' });
    if (signedIn) void reload();
  }, [signedIn, reload]);
  return { state, reload };
}

/** The buyer's history, `limit` rows a page. `more` adds the next page and answers how it went. */
export function useRewardHistory(limit: number) {
  const { live, customer } = useStore();
  const signedIn = live && customer !== null;
  const [state, setState] = useState<ReadState<HistoryPage>>({
    kind: signedIn ? 'loading' : 'off',
  });
  const isSignedOut = useSignedOut();
  const reload = useCallback(async () => {
    const result = await readHistory(limit, null);
    if (!isSignedOut(result)) setState(stateOf(result));
  }, [limit, isSignedOut]);
  useEffect(() => {
    setState({ kind: signedIn ? 'loading' : 'off' });
    if (signedIn) void reload();
  }, [signedIn, reload]);
  const cursor = state.kind === 'ok' ? state.value.nextCursor : null;
  const isReading = useRef(false);
  const more = useCallback(async (): Promise<boolean> => {
    if (cursor === null || isReading.current) return true;
    isReading.current = true;
    const next = await readHistory(limit, cursor);
    isReading.current = false;
    if (isSignedOut(next) || next.kind !== 'ok') return false;
    setState((before) =>
      before.kind === 'ok' && before.value.nextCursor === cursor
        ? {
            kind: 'ok',
            value: { ...next.value, events: [...before.value.events, ...next.value.events] },
          }
        : before,
    );
    return true;
  }, [cursor, limit, isSignedOut]);
  return { state, reload, more };
}
