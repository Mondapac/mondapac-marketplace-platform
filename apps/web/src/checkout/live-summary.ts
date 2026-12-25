'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ApiResult, CheckoutSummary, OrderRequestBody } from '../account/customer-api.ts';
import type { CartView } from '../cart/cart.ts';
import type { Money } from '../storefront/types.ts';

// The checkout summary of the server (BUG-054). The cart does not know the discounts promotions
// gives (a seller's 10% off, a code); only the server prices them, when it prices Pay. So once
// the address and every delivery are chosen, the page asks the server what Pay would charge now
// and shows that: the discount line and the total are the server's, and the total goes back as
// Pay's expected total. Until then the goods alone are asked for, as in the cart, so a coupon chosen
// there does not leave the total. After a "total changed" refusal the page asks again, so the next Pay is
// sent with the total of now and goes through.

/** The view with the server's figures: its discount, tax and total replace the page's own. */
export function withSummary(view: CartView, summary: CheckoutSummary): CartView {
  // A summary in another currency than the cart is not this cart's: the page keeps its own.
  if (summary.total.currency !== view.total.currency) return view;
  return {
    ...view,
    items: summary.items,
    discount: summary.discount,
    discountLines: summary.discountLines,
    gifts: summary.gifts,
    packDates: summary.packDates,
    total: summary.total,
    includedTax: summary.tax,
    includedTaxPending: false,
    freeDelivery: summary.freeDelivery,
    // Only the sellers of this cart: an entry for another seller has no group to sit under.
    sellerFreeDelivery:
      summary.sellerFreeDelivery?.filter((entry) =>
        view.groups.some((group) => group.seller.id === entry.sellerId),
      ) ?? null,
  };
}

/**
 * The view while a delivery is still to choose, with the server's figures of the goods alone (what the
 * cart showed): a coupon taken there is still off the total here. Each delivery chosen so far is added
 * at its price; what a promotion takes off delivery is only known once every one is chosen.
 */
export function withGoodsSummary(view: CartView, goods: CheckoutSummary): CartView {
  if (goods.total.currency !== view.total.currency) return view;
  const priced = withSummary(view, goods);
  const deliveryTax = view.groups.reduce((sum, g) => sum + (g.delivery?.tax.amount ?? 0), 0);
  const plus = (money: Money, amount: number): Money => ({
    ...money,
    amount: money.amount + amount,
  });
  return {
    ...priced,
    total: plus(priced.total, view.delivery.amount),
    includedTax: priced.includedTax && plus(priced.includedTax, deliveryTax),
    // Progress to free delivery depends on the address, which the goods were priced without.
    freeDelivery: view.freeDelivery,
    sellerFreeDelivery: view.sellerFreeDelivery,
  };
}

export type SummaryState =
  /** Nothing to ask yet (no saved address, a delivery not chosen) or not live. */
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly summary: CheckoutSummary }
  /** The server refused or could not answer: Pay's own check still stands. */
  | { readonly kind: 'failed' };

/**
 * The server's summary for `order` (null: nothing to ask). `key` names everything the price
 * depends on that the order body does not hold (the cart's lines): a new key asks again, and so
 * does `reload`. An answer to an older question is dropped.
 */
export function useCheckoutSummary(
  order: OrderRequestBody | null,
  key: string,
  read: (order: OrderRequestBody) => Promise<ApiResult<CheckoutSummary>>,
): { readonly state: SummaryState; readonly reload: () => void } {
  const [asked, setAsked] = useState(0);
  const question = order === null ? null : `${JSON.stringify(order)}|${key}|${asked}`;
  const [answer, setAnswer] = useState<{
    readonly question: string;
    readonly state: SummaryState;
  } | null>(null);
  useEffect(() => {
    if (order === null || question === null) return;
    let current = true;
    read(order).then(
      (result) => {
        if (!current) return;
        setAnswer({
          question,
          state:
            result.kind === 'ok' ? { kind: 'ready', summary: result.value } : { kind: 'failed' },
        });
      },
      () => {
        if (current) setAnswer({ question, state: { kind: 'failed' } });
      },
    );
    return () => {
      current = false;
    };
    // The question names the order, the key and the reloads: the order object itself is new on
    // every render, so only the question is watched.
  }, [question]);
  const reload = useCallback(() => setAsked((n) => n + 1), []);
  const state: SummaryState =
    question === null
      ? { kind: 'idle' }
      : answer !== null && answer.question === question
        ? answer.state
        : { kind: 'loading' };
  return { state, reload };
}
