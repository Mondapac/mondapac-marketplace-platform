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
  /** The asked shops that give extra points on their own goods (PR 6.8). */
  readonly shops: readonly ShopEarning[];
}

interface ShopEarning {
  readonly sellerId: string;
  /** Extra points for each whole unit of the currency. */
  readonly perMajor: bigint;
  /** On these products only; null: on all the shop sells. */
  readonly productIds: ReadonlySet<string> | null;
}

/** Goods of one shop, in minor units after discounts. */
export interface ShopGoods {
  readonly sellerId: string;
  /** Absent: not known, so only a shop that gives points on everything counts. */
  readonly productId?: string | undefined;
  readonly amount: number;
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
  const shops = shopsOf(json.shops);
  return shops && { name, currency, divisor: BigInt(divisor), rates, shops };
}

/** The shops of the answer; none from an API that does not know them yet. */
function shopsOf(json: unknown): Earning['shops'] | undefined {
  if (json === undefined) return [];
  if (!Array.isArray(json)) return undefined;
  const shops: ShopEarning[] = [];
  for (const entry of json as unknown[]) {
    if (!isRecord(entry) || typeof entry.sellerId !== 'string') return undefined;
    const { sellerId, perMajor, productIds } = entry;
    if (!Number.isSafeInteger(perMajor) || (perMajor as number) < 0) return undefined;
    if (productIds !== null && !Array.isArray(productIds)) return undefined;
    shops.push({
      sellerId,
      perMajor: BigInt(perMajor as number),
      productIds: productIds && new Set(productIds as string[]),
    });
  }
  return shops;
}

/** The points of goods of `amount` minor units, rounded down as the server does. */
export function pointsFor({ divisor, rates }: Earning, amount: number): number {
  const goods = BigInt(Math.max(0, Math.trunc(amount)));
  const rate = rates.filter(({ from }) => from <= goods).at(-1)?.rate ?? 0n;
  return Number((goods * rate) / divisor);
}

/** The extra points of the shops these goods are from, rounded down for each shop as the server does. */
export function shopPointsFor({ shops, divisor }: Earning, goods: readonly ShopGoods[]): number {
  // `divisor` holds the hundredths of a rate and the minor units of the currency.
  const minorUnits = divisor / 100n;
  return shops.reduce((sum, { sellerId, perMajor, productIds }) => {
    const amount = goods
      .filter((one) => one.sellerId === sellerId)
      .filter(({ productId }) => productIds === null || productIds.has(productId ?? ''))
      .reduce((total, one) => total + Math.max(0, Math.trunc(one.amount)), 0);
    return sum + Number((BigInt(amount) * perMajor) / minorUnits);
  }, 0);
}

/** One read serves the product pages and the cart for some minutes, also the answer that it is off. */
const FRESH_MS = 5 * 60_000;
let stored: {
  /** Whose rate it is, and the shops asked about. */
  readonly key: string;
  readonly at: number;
  readonly answer: Promise<Earning | null>;
} | null = null;

/** Forgets the stored read (sign-out, a new level; tests). */
export function forgetEarning(): void {
  stored = null;
}

/** The most shops the API answers in one read. */
const MOST_SHOPS = 50;

function readEarning(email: string, shops: string): Promise<Earning | null> {
  const now = Date.now();
  const key = `${email} ${shops}`;
  if (stored === null || stored.key !== key || now - stored.at > FRESH_MS) {
    let isKept = true;
    const path = `loyalty/mine/earning${shops === '' ? '' : `?shops=${shops}`}`;
    const answer = call('GET', path, undefined, earningOf).then((result) => {
      isKept =
        result.kind === 'ok' || (result.kind === 'invalid' && result.code === 'loyalty.disabled');
      return result.kind === 'ok' ? result.value : null;
    });
    stored = { key, at: now, answer };
    // A failed read is not kept: the next page asks again.
    void answer.then(() => {
      if (!isKept && stored?.answer === answer) stored = null;
    });
  }
  return stored.answer;
}

/**
 * What a purchase from these shops gives the signed-in buyer; null for anyone else, while off, and
 * when not known.
 */
export function useEarning(sellerIds: readonly string[]): Earning | null {
  const { live, customer } = useStore();
  const email = live ? (customer?.email ?? null) : null;
  const shops = [...new Set(sellerIds)].sort().slice(0, MOST_SHOPS).join(',');
  const [earning, setEarning] = useState<Earning | null>(null);
  // Another shop in the cart keeps the number until the new answer is there.
  useEffect(() => setEarning(null), [email]);
  useEffect(() => {
    if (email === null) {
      forgetEarning();
      return;
    }
    let current = true;
    void readEarning(email, shops).then((answer) => {
      if (current) setEarning(answer);
    });
    return () => {
      current = false;
    };
  }, [email, shops]);
  return earning;
}
