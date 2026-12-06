'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { lineLimit } from '../cart/cart.ts';
import { unitOf } from '../cart/live-cart.ts';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { isolate } from '../i18n/bidi.ts';
import { useStore } from '../shell/store-context.tsx';
import type { AccountOrder, Money, OrderLine } from '../storefront/types.ts';
import { LineThumb } from './account-area.tsx';
import { useAccount } from './account-state.tsx';
import { Shelf } from './shelf.tsx';

/** The most cards the Buy again row shows; See all opens the delivered orders. */
export const MOST_BUY_AGAIN = 12;

/** One card of the Buy again row: a product the buyer received, once, from their newest order. */
export interface BoughtLine {
  readonly line: OrderLine;
  readonly sellerName: string;
}

/**
 * The products of the Buy again row: every line of a part that was delivered or collected, newest
 * order first, each sell unit once (its newest purchase). A line the cart cannot take (not a sell
 * unit of the live cart, nor a product of the sample catalogue) is left out. At most twelve.
 */
export function boughtLines(
  orders: readonly AccountOrder[],
  canAdd: (offerId: string) => boolean,
): readonly BoughtLine[] {
  const seen = new Set<string>();
  const cards: BoughtLine[] = [];
  for (const order of orders)
    for (const part of order.parts) {
      if (part.status !== 'delivered') continue;
      for (const line of part.lines) {
        if (seen.has(line.offerId) || !canAdd(line.offerId)) continue;
        seen.add(line.offerId);
        cards.push({ line, sellerName: part.sellerName });
        if (cards.length === MOST_BUY_AGAIN) return cards;
      }
    }
  return cards;
}

/**
 * "Buy again" on the account home (PR 2 of the "You" hub): the products of delivered orders,
 * sideways, each with its picture, name, store, the price the buyer last paid and an Add button
 * that puts one in the cart. The cart prices the line at today's price and says when an offer is
 * no longer sold (the API has no read of today's price by offer yet:
 * FE-20261206-buy-again-current-price). Hidden when nothing was delivered yet.
 */
export function YouBuyAgain() {
  const t = useTranslations('account.you.buy');
  const { orders } = useAccount();
  const { cartSource } = useStore();
  const cards = boughtLines(
    orders,
    (id) => cartSource.items[id] !== undefined || unitOf(id) !== null,
  );
  if (cards.length === 0) return null;
  return (
    <Shelf
      id="you-buy"
      title={t('title')}
      seeAll={{ href: '/account/orders?status=delivered', label: t('all') }}
    >
      {cards.map((card) => (
        <BuyCard key={card.line.offerId} {...card} />
      ))}
    </Shelf>
  );
}

function BuyCard({ line, sellerName }: BoughtLine) {
  const t = useTranslations('account.you.buy');
  const locale = useLocale();
  const { add, cartSource } = useStore();
  const [added, setAdded] = useState(false);
  const item = cartSource.items[line.offerId];
  // The sample catalogue knows today's price; a live sell unit is priced by the cart.
  const price: Money = item?.price ?? line.unitPrice;
  const titleId = `you-b-${line.offerId.replace(/[^a-z0-9]/gi, '')}`;
  return (
    <li className="you-card you-bc">
      <article aria-labelledby={titleId}>
        <LineThumb imageUrl={line.imageUrl} category={line.category} />
        <h3 id={titleId}>{line.name}</h3>
        <p className="you-meta">{isolate(sellerName, locale)}</p>
        <p className="you-price">
          {item === undefined ? (
            t('last-paid', { price: formatMoney(price, locale) })
          ) : (
            <b>{formatMoney(price, locale)}</b>
          )}
        </p>
        <div className="you-act">
          {/* aria-disabled, not disabled: the button keeps focus after the press. */}
          <button
            type="button"
            className="btn small ghost"
            aria-disabled={added || undefined}
            aria-label={t(added ? 'added-label' : 'add-label', { product: line.name })}
            onClick={() => {
              if (added) return;
              add(line.offerId, price, lineLimit(item?.lowStock));
              setAdded(true);
            }}
          >
            {added ? <Icon name="check" /> : <Icon name="plus" />}
            {added ? t('added') : t('add')}
          </button>
          <span className="sr-only" role="status">
            {added ? t('added-announce', { product: line.name }) : ''}
          </span>
        </div>
      </article>
    </li>
  );
}
