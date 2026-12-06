'use client';

import { useCallback, useEffect, useState } from 'react';
import { readMyReviews, readToReview } from './reviews-api.ts';
import {
  pendingOrdersOf,
  type MyReviews,
  type PendingOrder,
  type ToReview,
} from './reviews-model.ts';

/**
 * The buyer's reviews state on the account pages. `off`: the Market's reviews switch is off (or
 * the site is not on the API); nothing about reviews is shown. Reads once when the page opens.
 */
export type ReviewsState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'off' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly toReview: ToReview; readonly mine: MyReviews };

export function useReviews(live: boolean): {
  readonly state: ReviewsState;
  readonly reload: () => void;
} {
  const [state, setState] = useState<ReviewsState>(live ? { kind: 'loading' } : { kind: 'off' });
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!live) return;
    let current = true;
    void Promise.all([readToReview(), readMyReviews()]).then(([toReview, mine]) => {
      if (!current) return;
      if (toReview.kind === 'ok' && mine.kind === 'ok') {
        setState({ kind: 'ready', toReview: toReview.value, mine: mine.value });
        return;
      }
      // `reviews.disabled` answers 404: the switch is off, so the pages stay quiet about reviews.
      const off = [toReview, mine].some(
        (result) => result.kind === 'invalid' && result.code === 'reviews.disabled',
      );
      setState(off ? { kind: 'off' } : { kind: 'failed' });
    });
    return () => {
      current = false;
    };
  }, [live, round]);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  return { state, reload };
}

/**
 * The seller orders that wait for the buyer's review (reviews v2 phase 5b), newest delivery
 * first; null while unknown, when reviews are off or the read failed. One read of the buyer's own
 * to-review list; the orders pages and the reminder banner use it.
 */
export function usePendingOrders(live: boolean): readonly PendingOrder[] | null {
  const [pending, setPending] = useState<readonly PendingOrder[] | null>(null);
  useEffect(() => {
    if (!live) return;
    let current = true;
    void readToReview().then((result) => {
      if (current && result.kind === 'ok') setPending(pendingOrdersOf(result.value));
    });
    return () => {
      current = false;
    };
  }, [live]);
  return live ? pending : null;
}
