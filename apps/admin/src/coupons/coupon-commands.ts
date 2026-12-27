'use client';

import { useRef, useState } from 'react';
import type { ApiFailure } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';

/** How the panel words a refused coupon command: one message id per answer of the API. */
export type CouponProblem =
  | 'network'
  | 'unavailable'
  | 'denied'
  | 'disabled'
  | 'changed'
  | 'own-account'
  | 'tax-ruling'
  | 'decided'
  | 'own-request'
  | 'new-approver'
  | 'new-requester'
  | 'check'
  | 'generic';

const BY_CODE: Readonly<Record<string, CouponProblem>> = {
  network: 'network',
  'promotions.disabled': 'disabled',
  'promotions.not-found': 'changed',
  'promotions.invalid-state': 'changed',
  'promotions.own-account': 'own-account',
  'promotions.tax-ruling-pending': 'tax-ruling',
  'promotions.apology-decided': 'decided',
  'promotions.gift-coupon-decided': 'decided',
  'promotions.approver-is-requester': 'own-request',
  'promotions.approver-not-settled': 'new-approver',
  'promotions.requester-not-settled': 'new-requester',
  'promotions.unavailable': 'unavailable',
  'access.unavailable': 'unavailable',
  'validation.failed': 'check',
};

export const problemOf = (failure: ApiFailure): CouponProblem =>
  BY_CODE[failure.code] ?? (failure.status === 403 ? 'denied' : 'generic');

/**
 * Only a named 4xx proves that nothing was given. After any other answer the request may have been
 * carried out, so the same request keeps its key and a retry never gives a second coupon.
 */
export const isRefused = (failure: ApiFailure): boolean =>
  failure.status >= 400 && failure.status < 500 && failure.code in BY_CODE;

export type CouponAnswer<T> =
  | { readonly kind: 'done'; readonly body: T }
  | { readonly kind: 'failed'; readonly failure: ApiFailure }
  /** The code dialog was closed, the session ended or a call still runs: nothing to say. */
  | { readonly kind: 'silent' };

/** One POST at a time to a coupon route, asking for a fresh two-step code where the API wants one. */
export function useCouponCommand(csrfToken: string) {
  const guarded = useGuardedCall();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  async function run<T>(path: string, body: unknown): Promise<CouponAnswer<T>> {
    if (busy.current) return { kind: 'silent' };
    busy.current = true;
    setPending(true);
    const result = await guarded<T>('POST', path, body, csrfToken);
    busy.current = false;
    setPending(false);
    if (result.ok) return { kind: 'done', body: result.body };
    if (isStepUpCancelled(result)) return { kind: 'silent' };
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return { kind: 'silent' };
    }
    return { kind: 'failed', failure: result.failure };
  }

  return { run, pending };
}
