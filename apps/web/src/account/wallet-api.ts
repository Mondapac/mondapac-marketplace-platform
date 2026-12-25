'use client';

import { useEffect, useState } from 'react';
import type { Money } from '../storefront/types.ts';
import { useStore } from '../shell/store-context.tsx';
import { call, isRecord, type ApiResult } from './customer-api.ts';

// The buyer's own store credit ("You" hub PR 3): `GET wallet/me` through the same-origin relay.
// The API takes the customer from the session cookie, never from the request, and answers 404
// `wallet.disabled` while the Market's wallet is off. Read only: the storefront never moves credit.

/** The Market wallet's state; credit is spent only while it is `active`. */
export type WalletStatus = 'active' | 'paused' | 'frozen';

export interface ExpiringCredit {
  readonly amount: Money;
  /** ISO 8601 instant. */
  readonly expiresAt: string;
}

export interface WalletView {
  /** What the buyer can spend now. */
  readonly available: Money;
  /** What is set aside for orders in progress. */
  readonly held: Money;
  readonly status: WalletStatus;
  /** Promo credit that ends soon, soonest first. */
  readonly expiringSoon: readonly ExpiringCredit[];
  /**
   * Whether checkout takes store credit in this Market, as the API says. Without it the Rewards
   * page says that it cannot be used yet, and never advises to use credit that ends soon.
   */
  readonly spendsAtCheckout: boolean;
}

const CURRENCY = /^[A-Z]{3}$/;
const MINOR = /^-?[0-9]{1,15}$/;
const STATUSES: ReadonlySet<string> = new Set(['active', 'paused', 'frozen']);

/** Minor units the API sends as a decimal string, or null when it is not a safe whole number. */
function minor(value: unknown): number | null {
  if (typeof value !== 'string' || !MINOR.test(value)) return null;
  const amount = Number(value);
  return Number.isSafeInteger(amount) ? amount : null;
}

/** The wallet answer, or undefined when it is not one the page can show (any field wrong). */
export function walletOf(json: Record<string, unknown>): WalletView | undefined {
  const currency = typeof json.currency === 'string' ? json.currency : '';
  if (!CURRENCY.test(currency)) return undefined;
  const available = minor(json.available);
  const held = minor(json.held);
  const status = typeof json.marketStatus === 'string' ? json.marketStatus : '';
  if (available === null || held === null || !STATUSES.has(status)) return undefined;
  if (!Array.isArray(json.expiringSoon)) return undefined;
  const expiringSoon: ExpiringCredit[] = [];
  for (const lot of json.expiringSoon) {
    if (!isRecord(lot)) return undefined;
    const amount = minor(lot.amount);
    const expiresAt = typeof lot.expiresAt === 'string' ? lot.expiresAt : '';
    if (amount === null || amount <= 0 || Number.isNaN(Date.parse(expiresAt))) return undefined;
    expiringSoon.push({ amount: { amount, currency }, expiresAt });
  }
  return {
    available: { amount: available, currency },
    held: { amount: held, currency },
    status: status as WalletStatus,
    expiringSoon,
    spendsAtCheckout: json.spendsAtCheckout === true,
  };
}

/** `GET wallet/me`: the signed-in buyer's credit. */
export function readMyWallet(): Promise<ApiResult<WalletView>> {
  return call('GET', 'wallet/me', undefined, walletOf);
}

/** What the hub and the credit page know of the wallet. */
export type WalletState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ok'; readonly wallet: WalletView }
  /** The Market has no wallet (off), or this is the sample store: no credit is shown anywhere. */
  | { readonly kind: 'off' }
  | { readonly kind: 'failed' };

/** One read serves the quick button, the account grid and the credit page for half a minute. */
const FRESH_MS = 30_000;
let stored: { readonly at: number; readonly answer: Promise<WalletState> } | null = null;

function stateOf(result: ApiResult<WalletView>): WalletState {
  if (result.kind === 'ok') return { kind: 'ok', wallet: result.value };
  if (result.kind === 'invalid' && result.code === 'wallet.disabled') return { kind: 'off' };
  return { kind: 'failed' };
}

function readWalletState(fresh: boolean): Promise<WalletState> {
  const now = Date.now();
  if (fresh || stored === null || now - stored.at > FRESH_MS) {
    const answer = readMyWallet().then(stateOf);
    stored = { at: now, answer };
    // A failed read is not kept: the next page asks again.
    void answer.then((state) => {
      if (state.kind === 'failed' && stored?.answer === answer) stored = null;
    });
  }
  return stored.answer;
}

/** Forgets the stored read (sign-out; tests). */
export function forgetWallet(): void {
  stored = null;
}

/**
 * The signed-in buyer's wallet: read live only (the sample store has none), forgotten when the
 * buyer signs out. `retry` reads it again.
 */
export function useWallet(): { readonly state: WalletState; readonly retry: () => void } {
  const { live, customer } = useStore();
  const signedIn = live && customer !== null;
  const [state, setState] = useState<WalletState>(signedIn ? { kind: 'loading' } : { kind: 'off' });
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!signedIn) {
      if (customer === null) forgetWallet();
      setState({ kind: 'off' });
      return;
    }
    let current = true;
    setState({ kind: 'loading' });
    void readWalletState(round > 0).then((next) => {
      if (current) setState(next);
    });
    return () => {
      current = false;
    };
  }, [signedIn, customer, round]);
  return { state, retry: () => setRound((n) => n + 1) };
}
