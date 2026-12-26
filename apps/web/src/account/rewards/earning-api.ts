'use client';

import { useEffect, useState } from 'react';
import { useStore } from '../../shell/store-context.tsx';
import { call, isRecord } from '../customer-api.ts';

// What a purchase gives in points (marketing plan PR 6.4): `GET loyalty/mine/earning`, the rate of the
// signed-in buyer's own level. The order itself is counted by the server when it is paid.

export interface Earning {
  readonly name: string;
  readonly currency: string;
  readonly divisor: bigint;
  /** Rising by `from`. */
  readonly rates: readonly { readonly from: bigint; readonly rate: bigint }[];
}

const DIGITS = /^[0-9]{1,15}$/;

/** The answer, or undefined when a part cannot be read: a wrong number is worse than none. */
export function earningOf(json: Record<string, unknown>): Earning | undefined {
  const { name, currency, divisor } = json;
  if (typeof name !== 'string' || typeof currency !== 'string') return undefined;
  if (typeof divisor !== 'string' || !DIGITS.test(divisor) || BigInt(divisor) === 0n) {
    return undefined;
  }
  if (!Array.isArray(json.rates)) return undefined;
  const rates: Earning['rates'][number][] = [];
  for (const entry of json.rates as unknown[]) {
    if (!isRecord(entry)) return undefined;
    const { fromMinor, rate } = entry;
    if (typeof fromMinor !== 'string' || !DIGITS.test(fromMinor)) return undefined;
    if (!Number.isSafeInteger(rate) || (rate as number) < 0) return undefined;
    rates.push({ from: BigInt(fromMinor), rate: BigInt(rate as number) });
  }
  return { name, currency, divisor: BigInt(divisor), rates };
}

/** The points of goods of `amount` minor units, rounded down as the server does. */
export function pointsFor({ divisor, rates }: Earning, amount: number): number {
  const goods = BigInt(Math.max(0, Math.trunc(amount)));
  const rate = rates.filter(({ from }) => from <= goods).at(-1)?.rate ?? 0n;
  return Number((goods * rate) / divisor);
}

/** One read serves the product pages and the cart for some minutes, also the answer that it is off. */
const FRESH_MS = 5 * 60_000;
let stored: {
  /** Whose rate it is. */
  readonly email: string;
  readonly at: number;
  readonly answer: Promise<Earning | null>;
} | null = null;

/** Forgets the stored read (sign-out, a new level; tests). */
export function forgetEarning(): void {
  stored = null;
}

function readEarning(email: string): Promise<Earning | null> {
  const now = Date.now();
  if (stored === null || stored.email !== email || now - stored.at > FRESH_MS) {
    let isKept = true;
    const answer = call('GET', 'loyalty/mine/earning', undefined, earningOf).then((result) => {
      isKept =
        result.kind === 'ok' || (result.kind === 'invalid' && result.code === 'loyalty.disabled');
      return result.kind === 'ok' ? result.value : null;
    });
    stored = { email, at: now, answer };
    // A failed read is not kept: the next page asks again.
    void answer.then(() => {
      if (!isKept && stored?.answer === answer) stored = null;
    });
  }
  return stored.answer;
}

/** What a purchase gives the signed-in buyer; null for anyone else, while off, and when not known. */
export function useEarning(): Earning | null {
  const { live, customer } = useStore();
  const email = live ? (customer?.email ?? null) : null;
  const [earning, setEarning] = useState<Earning | null>(null);
  useEffect(() => {
    setEarning(null);
    if (email === null) {
      forgetEarning();
      return;
    }
    let current = true;
    void readEarning(email).then((answer) => {
      if (current) setEarning(answer);
    });
    return () => {
      current = false;
    };
  }, [email]);
  return earning;
}
