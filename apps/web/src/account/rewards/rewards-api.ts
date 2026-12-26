'use client';

import { useCallback, useEffect, useState } from 'react';
import { useStore } from '../../shell/store-context.tsx';
import type { CartCoupon, DiscountCodeAnswer, Money } from '../../storefront/types.ts';
import { call, isRecord, type ApiResult } from '../customer-api.ts';
import { useSignedOut } from './use-signed-out.ts';

// The buyer's own coupons and added codes (marketing plan PR 1.5): `GET promotions/coupons/mine` and
// `POST promotions/coupons` through the same-origin relay. The API takes the buyer from the session
// cookie. The list says what each gives; what one saves on a cart is the cart's to say.

export type CouponState = 'ready' | 'held' | 'used' | 'ended';

export interface MyCoupon {
  readonly id: string;
  /** Sent as the code. Not shown: it may be a reference, which is nothing the buyer knows. */
  readonly use: string;
  /** The text of a public code the buyer added; null for the others. */
  readonly code: string | null;
  readonly state: CouponState;
  readonly reward: CartCoupon['reward'];
  /** The most a percentage takes off; null for no limit. */
  readonly cap: Money | null;
  readonly minSpend: Money | null;
  /** ISO 8601 instant; null for no end. */
  readonly endsAt: string | null;
  /** How many of the buyer's orders may use it; null for no limit of their own. */
  readonly maxUses: number | null;
  readonly uses: number;
  /** Good for some products or shops only. */
  readonly limitedItems: boolean;
  /** The one shop it is good at. */
  readonly store: { readonly name: string; readonly slug: string } | null;
}

/** The first-order discount: it comes off by itself, without a code. */
export type FirstOrder = Pick<MyCoupon, 'reward' | 'cap' | 'minSpend'>;

export interface MyRewards {
  /** Newest first. */
  readonly coupons: readonly MyCoupon[];
  /** False while promotions are off. */
  readonly canAddCode: boolean;
  /** Only while this buyer would really get it. */
  readonly firstOrder: FirstOrder | null;
}

const CURRENCY = /^[A-Z]{3}$/;
const MINOR = /^[0-9]{1,15}$/;
const STATES: ReadonlySet<unknown> = new Set(['ready', 'held', 'used', 'ended']);

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** Minor units of a decimal string, null for none, undefined when it is not an amount. */
function amountOf(value: unknown, currency: string): Money | null | undefined {
  if (value === null) return null;
  return typeof value === 'string' && MINOR.test(value)
    ? { amount: Number(value), currency }
    : undefined;
}

/** What a coupon or the first-order discount gives; undefined when a part cannot be read. */
function termsOf(entry: Record<string, unknown>): FirstOrder | undefined {
  const { currency, reward } = entry;
  if (typeof currency !== 'string' || !CURRENCY.test(currency) || !isRecord(reward)) {
    return undefined;
  }
  const cap = amountOf(entry.capMinor, currency);
  const minSpend = amountOf(entry.minSpendMinor, currency);
  if (cap === undefined || minSpend === undefined) return undefined;
  if (reward.kind === 'FREE_DELIVERY') return { reward: { kind: 'free-delivery' }, cap, minSpend };
  const { bps } = reward;
  if (reward.kind === 'PERCENT' && typeof bps === 'number' && bps > 0 && bps <= 10_000) {
    return { reward: { kind: 'percent', percent: bps / 100 }, cap, minSpend };
  }
  const amount = reward.kind === 'FIXED' ? amountOf(reward.amountMinor, currency) : undefined;
  return amount == null || amount.amount === 0
    ? undefined
    : { reward: { kind: 'fixed', amount }, cap, minSpend };
}

/** One item of the list; undefined for one that cannot be shown (cancelled, or a part unreadable). */
function couponOf(entry: unknown): MyCoupon | undefined {
  if (!isRecord(entry) || !STATES.has(entry.state)) return undefined;
  const { id, use, code, endsAt, maxUses, uses, store } = entry;
  const terms = termsOf(entry);
  if (terms === undefined || typeof id !== 'string' || typeof use !== 'string') return undefined;
  if (!isCount(uses) || (maxUses !== null && !isCount(maxUses))) return undefined;
  // An end that cannot be read must not turn into "no end".
  if (endsAt !== null && (typeof endsAt !== 'string' || Number.isNaN(Date.parse(endsAt)))) {
    return undefined;
  }
  return {
    ...terms,
    id,
    use,
    code: typeof code === 'string' ? code : null,
    state: entry.state as CouponState,
    endsAt,
    maxUses,
    uses,
    limitedItems: entry.limitedItems === true,
    store:
      isRecord(store) && typeof store.name === 'string' && typeof store.slug === 'string'
        ? { name: store.name, slug: store.slug }
        : null,
  };
}

/** The answer of the list, or undefined when it is not one the page can show. */
export function rewardsOf(json: Record<string, unknown>): MyRewards | undefined {
  if (!Array.isArray(json.coupons) || typeof json.canAddCode !== 'boolean') return undefined;
  return {
    coupons: (json.coupons as unknown[]).flatMap((entry) => couponOf(entry) ?? []),
    canAddCode: json.canAddCode,
    firstOrder: isRecord(json.firstOrder) ? (termsOf(json.firstOrder) ?? null) : null,
  };
}

export const readMyRewards = (): Promise<ApiResult<MyRewards>> =>
  call('GET', 'promotions/coupons/mine', undefined, rewardsOf);

/** Why a code was not added: the server's reason, or `failed` when there was no answer. */
export type AddRefusal = Extract<DiscountCodeAnswer, { status: 'refused' }>['reason'] | 'failed';
export type AddAnswer =
  | { readonly kind: 'added'; readonly id: string }
  | { readonly kind: 'refused'; readonly reason: Exclude<AddRefusal, 'minimum-spend'> };

const REFUSALS: ReadonlySet<unknown> = new Set(['ended', 'own-limit-reached', 'no-saving']);

/** Adds a code to the account. It takes no use of the code. */
export async function addCode(code: string): Promise<AddAnswer> {
  const result = await call(
    'POST',
    'promotions/coupons',
    { code },
    (json): AddAnswer | undefined =>
      isRecord(json.coupon) && typeof json.coupon.id === 'string'
        ? // A code that was in the account already comes back as it is now, also when it is over.
          json.coupon.state === 'used'
          ? { kind: 'refused', reason: 'own-limit-reached' }
          : json.coupon.state === 'ended'
            ? { kind: 'refused', reason: 'ended' }
            : { kind: 'added', id: json.coupon.id }
        : json.coupon === null && typeof json.refusal === 'string'
          ? {
              kind: 'refused',
              reason: REFUSALS.has(json.refusal)
                ? (json.refusal as 'ended' | 'own-limit-reached' | 'no-saving')
                : 'not-usable',
            }
          : undefined,
  );
  if (result.kind === 'ok') return result.value;
  if (result.kind === 'throttled') return { kind: 'refused', reason: 'too-many-attempts' };
  // 400: a text that cannot be a code.
  return {
    kind: 'refused',
    reason:
      result.kind === 'invalid' && result.code === 'validation.failed' ? 'not-usable' : 'failed',
  };
}

export type RewardsState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ok'; readonly rewards: MyRewards }
  /** The sample store: there is nobody's list to read. */
  | { readonly kind: 'off' }
  | { readonly kind: 'failed' };

/**
 * The signed-in buyer's coupons, read each time the page opens: using one, or an order, changes them.
 * `reload` reads them again; what is on the page stays until the answer comes, and stays when a
 * reload after a good read fails. It answers whether the read was good.
 */
export function useMyRewards(): {
  readonly state: RewardsState;
  readonly reload: () => Promise<boolean>;
} {
  const { live, customer } = useStore();
  const signedIn = live && customer !== null;
  const [state, setState] = useState<RewardsState>({ kind: signedIn ? 'loading' : 'off' });
  const isSignedOut = useSignedOut();
  const reload = useCallback(async () => {
    const result = await readMyRewards();
    if (isSignedOut(result)) return false;
    setState((before) =>
      result.kind === 'ok'
        ? { kind: 'ok', rewards: result.value }
        : before.kind === 'ok'
          ? before
          : { kind: 'failed' },
    );
    return result.kind === 'ok';
  }, [isSignedOut]);
  useEffect(() => {
    setState({ kind: signedIn ? 'loading' : 'off' });
    if (signedIn) void reload();
  }, [signedIn, reload]);
  return { state, reload };
}
