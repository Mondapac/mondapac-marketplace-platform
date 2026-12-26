'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { lineLimit } from '../cart/cart.ts';
import { unitKey } from '../cart/live-cart.ts';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import type { ProductOffer } from '../storefront/types.ts';

/**
 * Add to cart for one offer; after the first add it becomes a - n + stepper capped by the units
 * left. `wide` fills the buy box and notes "In your cart"; `bar` is the sticky buy bar's compact
 * form and `small` the button of an Other sellers row.
 */
export function BuyControl({
  offer,
  variant,
  replace = false,
}: {
  readonly offer: ProductOffer;
  readonly variant: 'wide' | 'bar' | 'small';
  /** Inside a window with its own history entry: View cart takes that entry's place. */
  readonly replace?: boolean;
}) {
  const t = useTranslations('product');
  const { cart, add: addToCart, remove, online } = useStore();
  const off = online ? undefined : true;
  // A real offer is carted by its sell unit (the priced Variant); a sample offer by its id.
  const id =
    offer.variantId === undefined
      ? offer.id
      : unitKey({ offerId: offer.id, variantId: offer.variantId });
  const quantity = cart[id]?.quantity ?? 0;
  const limit = lineLimit(offer.lowStock);
  // The cart keeps the unit at its own price and takes a sale off as a discount.
  const cartPrice = offer.cartPrice ?? offer.price;
  // After an add the seller is named ("Added from X"), so a buyer sees whose offer went in.
  const [added, setAdded] = useState(0);
  useEffect(() => {
    if (added === 0) return;
    const timer = setTimeout(() => setAdded(0), 6000);
    return () => clearTimeout(timer);
  }, [added]);
  // The first add swaps the button for the stepper, the last removal swaps it back, and the limit
  // disables Increase: the focus moves on, or a keyboard would start again at the top (and a dialog
  // would lose its keys).
  const next = useRef<HTMLButtonElement>(null);
  const focused = useRef(false);
  const press = (event: MouseEvent<HTMLButtonElement>, act: () => void) => {
    focused.current = document.activeElement === event.currentTarget;
    act();
  };
  useEffect(() => {
    if (!focused.current) return;
    focused.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body || active.matches(':disabled'))
      next.current?.focus({ preventScroll: true });
  }, [quantity]);
  const add = (unitId: string, price: ProductOffer['price'], max: number) => {
    addToCart(unitId, price, max);
    setAdded((n) => n + 1);
  };
  const notice =
    added === 0 ? null : (
      <p
        className={
          variant === 'wide' ? 'addnote' : variant === 'bar' ? 'addnote bar' : 'addnote sr-only'
        }
        role="status"
      >
        {t('added-from', { seller: offer.seller.name })}
        {variant === 'wide' ? (
          <>
            {' · '}
            <Link href="/cart" replace={replace}>
              {t('view-cart')}
            </Link>
          </>
        ) : null}
      </p>
    );
  if (limit === 0)
    return (
      <button className={`btn ${variant}`} type="button" disabled>
        {t('out-of-stock')}
      </button>
    );
  if (quantity === 0)
    return (
      <>
        <button
          ref={next}
          className={`btn ${variant} ctl`}
          type="button"
          aria-disabled={off}
          {...(variant === 'small'
            ? { 'aria-label': t('add-offer', { seller: offer.seller.name }) }
            : {})}
          onClick={(event) => press(event, () => add(id, cartPrice, limit))}
        >
          {variant === 'small' ? null : <Icon name="bag" />}
          {t('add-to-cart')}
        </button>
        {notice}
      </>
    );
  const full = quantity >= limit;
  return (
    <>
      <div className={`qrow ${variant} ctl`}>
        <div className="qstep" role="group" aria-label={t('quantity')}>
          <button
            type="button"
            aria-label={t('decrease')}
            aria-disabled={off}
            ref={full ? next : undefined}
            onClick={(event) => press(event, () => remove(id))}
          >
            <Icon name="minus" />
          </button>
          <output className="num" aria-live="polite">
            {quantity}
          </output>
          <button
            ref={full ? undefined : next}
            type="button"
            aria-label={t('increase')}
            aria-disabled={off}
            disabled={full}
            onClick={(event) => press(event, () => add(id, cartPrice, limit))}
          >
            <Icon name="plus" />
          </button>
        </div>
        {variant === 'wide' ? (
          <span className="incart">{full ? t('in-cart-max') : t('in-cart')}</span>
        ) : null}
      </div>
      {notice}
    </>
  );
}
