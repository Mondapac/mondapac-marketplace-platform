'use client';

import { useEffect, useState } from 'react';
import * as api from '../account/customer-api.ts';
import type { CheckoutSummary } from '../account/customer-api.ts';
import { withSummary } from '../checkout/live-summary.ts';
import { useStore } from '../shell/store-context.tsx';
import { cartKey, viewCart, type CartView } from './cart.ts';

// The cart's discounts (BUG-054 part 2). The cart does not know what promotions gives (a seller's
// 10% off): only the server prices that, the same way it prices Pay. So a signed-in buyer's live
// cart asks `POST /orders/summary` without an address (the goods only, no delivery) and shows the
// server's discount and total. Asking waits until the quantities stop changing, so a buyer
// pressing "+" does not make one call per press. A guest has no customer for promotions to price
// for, and a failed or slow ask leaves the cart as it was: the price without a discount, which
// checkout then corrects with the server's own summary.

/** How long the cart's quantities must stay unchanged before the server is asked. */
export const CART_PRICE_DELAY_MS = 400;

/** The view of the cart; for a signed-in live buyer, with the server's discount and total. */
export function useServerPricedView(active = true): CartView | null {
  const { cart, cartSource, discount, customer, live } = useStore();
  const base = viewCart(cart, cartSource, discount);
  const key = cartKey(cart);
  const ask = active && live && customer !== null && base !== null;
  const [answer, setAnswer] = useState<{
    readonly key: string;
    readonly summary: CheckoutSummary;
  } | null>(null);
  useEffect(() => {
    if (!ask) return;
    let current = true;
    const timer = window.setTimeout(() => {
      api.readCartSummary().then(
        (result) => {
          if (current && result.kind === 'ok') setAnswer({ key, summary: result.value });
        },
        () => undefined,
      );
    }, CART_PRICE_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [ask, key]);
  // An answer to other quantities is not this cart's: the view is then the cart's own.
  return ask && base !== null && answer !== null && answer.key === key
    ? withSummary(base, answer.summary)
    : base;
}
