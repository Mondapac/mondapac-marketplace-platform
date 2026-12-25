'use client';

import { useEffect, useState } from 'react';
import * as api from '../account/customer-api.ts';
import type { CheckoutSummary } from '../account/customer-api.ts';
import { withSummary } from '../checkout/live-summary.ts';
import { useStore } from '../shell/store-context.tsx';
import { codeToSend, mayStillWork } from './discount-code.ts';
import { automaticDiscountOf, cartKey, summarise, viewCart, type CartView } from './cart.ts';
import type { Money } from '../storefront/types.ts';

// The cart's discounts (BUG-054 part 2). The cart does not know what promotions gives (a seller's
// 10% off): only the server prices that, the same way it prices Pay. So a signed-in buyer's live
// cart asks `POST /orders/summary` without an address (the goods only, no delivery) and shows the
// server's discount and total. Asking waits until the quantities stop changing, so a buyer
// pressing "+" does not make one call per press. A guest has no customer for promotions to price
// for: `GET /cart` then says what the goods get off without a code and whoever buys, so the cart
// agrees with the sale prices of the cards (marketing plan PR 2.5). A failed or slow ask leaves the
// cart with that figure, which checkout then corrects with the server's own summary.

/** How long the cart's quantities must stay unchanged before the server is asked. */
export const CART_PRICE_DELAY_MS = 400;

/** The view of the cart; for a signed-in live buyer, with the server's discount and total. */
export function useServerPricedView(active = true): CartView | null {
  const { cart, cartSource, discount, live } = useStore();
  // Live, only the server says what a code gives: the page takes nothing off by itself.
  const base = viewCart(cart, cartSource, live ? null : discount);
  const summary = useServerSummary(active, base !== null);
  return base !== null && summary !== null ? withSummary(base, summary) : base;
}

/**
 * The cart's total for the header button: the server's total when this buyer has one (the same
 * figure the cart and the drawer show), otherwise the cart's own sum less
 * the automatic discount. Null when the cart is empty.
 */
export function useCartTotal(): { readonly count: number; readonly total: Money | null } {
  const { cart, cartSource } = useStore();
  const { count, total } = summarise(cart);
  const off = automaticDiscountOf(cart, cartSource);
  const own = {
    count,
    total: total === null || off === null ? total : { ...total, amount: total.amount - off.amount },
  };
  const summary = useServerSummary(true, own.total !== null);
  return summary !== null && own.total !== null && summary.total.currency === own.total.currency
    ? { count: own.count, total: summary.total }
    : own;
}

/**
 * The server's summary of the goods in the cart now (null: not answered yet, or failed). While not
 * `active` nothing is asked; the last answer stands as long as it is about this cart and code.
 * `delay`: how long the cart must stay unchanged first; none where its quantities cannot change.
 */
export function useServerSummary(
  active: boolean,
  hasCart: boolean,
  delay = CART_PRICE_DELAY_MS,
): CheckoutSummary | null {
  const { cart, customer, live, deliverTo, discount, noteCodeAnswer, notePriceFailed } = useStore();
  // The Deliver-to postcode only tells the server which delivery zone's free-delivery card to
  // answer; a new location asks again.
  const postcode = deliverTo?.postcode;
  const code = codeToSend(discount);
  const question = `${cartKey(cart)}|${postcode ?? ''}`;
  const key = `${question}|${code ?? ''}`;
  const priced = live && customer !== null && hasCart;
  const ask = active && priced;
  const [answer, setAnswer] = useState<{
    readonly key: string;
    readonly summary: CheckoutSummary;
  } | null>(null);
  useEffect(() => {
    if (!ask) return;
    let current = true;
    const timer = window.setTimeout(() => {
      api.readCartSummary(postcode, code).then(
        (result) => {
          if (!current) return;
          if (result.kind !== 'ok') {
            notePriceFailed();
            return;
          }
          const { value } = result;
          // A code refused for good is not sent again: this answer is then also the one without it.
          const without = value.code !== null && !mayStillWork(value.code);
          setAnswer({ key: without ? `${question}|` : key, summary: value });
          noteCodeAnswer(code, value);
        },
        () => {
          if (current) notePriceFailed();
        },
      );
    }, delay);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [ask, key, question, postcode, code, delay, noteCodeAnswer, notePriceFailed]);
  // An answer to other quantities is not this cart's: the view is then the cart's own.
  return priced && answer !== null && answer.key === key ? answer.summary : null;
}
