'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { formatMoney } from '../format/money.ts';
import { CategoryArt } from '../icons/category-icon.tsx';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import type { CartItem, FreeDelivery } from '../storefront/types.ts';
import type { CartGroupLine, CartView } from './cart.ts';

// Pieces the cart drawer, the cart page and checkout share.

/**
 * A line's photo, or its department's illustration when there is none or the photo cannot be
 * loaded (BUG-F12: a broken-image icon in the order summary).
 */
export function ItemThumb({ item }: { readonly item: CartItem }) {
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <span className="cim" aria-hidden="true">
      {item.imageUrl && broken !== item.imageUrl ? (
        <img
          src={item.imageUrl}
          alt=""
          width={64}
          height={64}
          loading="lazy"
          decoding="async"
          onError={() => setBroken(item.imageUrl ?? null)}
        />
      ) : (
        <CategoryArt code={item.category} />
      )}
    </span>
  );
}

/** The - n + stepper of a cart line, capped by the line's limit; `small` is the drawer's. */
export function LineStepper({
  line,
  small = false,
}: {
  readonly line: CartGroupLine;
  readonly small?: boolean;
}) {
  const t = useTranslations('cart');
  const { add, remove } = useStore();
  return (
    <div
      className={small ? 'qs sm' : 'qs'}
      role="group"
      aria-label={t('quantity-for', { name: line.item.name })}
    >
      <button type="button" aria-label={t('decrease')} onClick={() => remove(line.id)}>
        <Icon name="minus" />
      </button>
      <output className="num" aria-live="polite">
        {line.quantity}
      </output>
      <button
        type="button"
        aria-label={t('increase')}
        disabled={line.quantity >= line.limit}
        onClick={() => add(line.id, line.item.price, line.limit)}
      >
        <Icon name="plus" />
      </button>
    </div>
  );
}

/** The Remove link of a cart line. */
export function RemoveLine({ line }: { readonly line: CartGroupLine }) {
  const t = useTranslations('cart');
  const { removeLine } = useStore();
  return (
    <button
      className="lnk"
      type="button"
      aria-label={t('remove-item', { name: line.item.name })}
      onClick={() => removeLine(line.id)}
    >
      {t('remove')}
    </button>
  );
}

/**
 * Items, delivery and total, with the tax the total includes. `discountCode` names the code of a
 * placed order; otherwise the applied code is read from the store.
 */
export function SummaryTotals({
  view,
  discountCode,
  deliveryLoading = false,
  progress = false,
}: {
  readonly view: CartView;
  readonly discountCode?: string | null;
  /** Checkout: the delivery prices are still being asked (a placeholder shows). */
  readonly deliveryLoading?: boolean;
  /** Checkout with several sellers: shows how many deliveries are chosen, and "Total so far". */
  readonly progress?: boolean;
}) {
  const t = useTranslations('cart');
  const locale = useLocale();
  const { discount } = useStore();
  const code = discountCode === undefined ? discount?.code : discountCode;
  const money = (m: CartView['total']) => formatMoney(m, locale);
  return (
    <>
      <dl>
        <div>
          <dt>{t('summary-items', { count: view.count })}</dt>
          <dd className="num">{money(view.items)}</dd>
        </div>
        {/* A code's discount names the code; the discounts the server gives without one (a
            seller's offer, BUG-054) show as Discounts. */}
        {view.discount.amount > 0 ? (
          <div className="dsc">
            <dt>{code ? t('summary-discount', { code }) : t('summary-discounts')}</dt>
            <dd className="num">−{money(view.discount)}</dd>
          </div>
        ) : null}
        <div>
          <dt>
            {progress && view.groups.length > 1 && view.deliveryPending
              ? t('summary-delivery-chosen', {
                  chosen: view.groups.filter((g) => g.delivery !== null).length,
                  count: view.groups.length,
                })
              : t('summary-delivery', { count: view.groups.length })}
          </dt>
          <dd className="num">
            {deliveryLoading ? (
              <i className="sk" aria-hidden="true" />
            ) : view.deliveryPending ? (
              progress && view.groups.length > 1 ? (
                t('delivery-to-choose')
              ) : (
                t('delivery-at-checkout')
              )
            ) : (
              money(view.delivery)
            )}
          </dd>
        </div>
        <div className="tot">
          <dt>
            {view.deliveryPending && !deliveryLoading
              ? progress && view.groups.length > 1
                ? t('total-so-far')
                : t('total-before-delivery')
              : t('total')}
          </dt>
          <dd className="num">{money(view.total)}</dd>
        </div>
        {/* Unknown tax shows no line; after a change its place is kept until the new figure. */}
        {view.includedTax !== null || view.includedTaxPending ? (
          <div className="gst">
            <dt>{t('gst-included')}</dt>
            <dd className="num">
              {view.includedTax === null ? (
                <i className="sk" aria-hidden="true" />
              ) : (
                money(view.includedTax)
              )}
            </dd>
          </div>
        ) : null}
      </dl>
    </>
  );
}

/**
 * "Have a discount code?" in the order summary: one input and Apply (Enter works); an applied
 * code is a chip with Remove. Sample data: the code is checked against the source's sample list
 * until the backend's validate endpoint exists. `startOpen` (checkout) shows the input at once;
 * the input takes the focus only when the link opened it.
 */
export function DiscountBox({ startOpen = false }: { readonly startOpen?: boolean }) {
  const t = useTranslations('cart');
  const { cartSource, discount, setDiscount, live } = useStore();
  const [open, setOpen] = useState(startOpen);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const opened = useRef(false);
  const id = useId();
  useEffect(() => {
    if (open && opened.current) input.current?.focus();
  }, [open]);

  // Discount codes have no backend yet: with the API on there is no code box (the preview keeps
  // it, checked against the sample list).
  if (live) return null;
  if (discount)
    return (
      <div className="dcb">
        <span className="dchip">
          <Icon name="tag" />
          <b>{discount.code}</b> {t('discount-applied', { percent: discount.percentOff })}
        </span>
        <button
          className="lnk"
          type="button"
          aria-label={t('discount-remove', { code: discount.code })}
          onClick={() => {
            setDiscount(null);
            setCode('');
            setOpen(startOpen);
          }}
        >
          {t('remove')}
        </button>
      </div>
    );
  if (!open)
    return (
      <button
        className="lnk dcl"
        type="button"
        onClick={() => {
          opened.current = true;
          setOpen(true);
        }}
      >
        <Icon name="tag" />
        {t('discount-open')}
      </button>
    );
  return (
    <form
      className="dcf"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const value = code.trim().toUpperCase();
        const found = value ? cartSource.sampleDiscounts[value] : undefined;
        if (!value) setError(t('discount-empty'));
        else if (!found) setError(t('discount-invalid'));
        else {
          setError(null);
          setDiscount(found);
          setOpen(false);
        }
      }}
    >
      <label htmlFor={id}>{t('discount-label')}</label>
      <div className="dcrow">
        <input
          id={id}
          ref={input}
          value={code}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-help`}
          onChange={(event) => setCode(event.target.value)}
        />
        <button className="btn small" type="submit">
          {t('discount-apply')}
        </button>
      </div>
      {error ? (
        <span className="err" id={`${id}-help`} role="alert">
          {error}
        </span>
      ) : (
        <small id={`${id}-help`}>{t('discount-hint')}</small>
      )}
    </form>
  );
}

/**
 * The free-delivery progress card at the top of the order summary: how much is still to add, a bar
 * that fills as the goods grow, and the same card in green once delivery is free. Everything on it
 * is the server's answer (`view.freeDelivery`, or `view.sellerFreeDelivery` in the per-seller mode,
 * where it counts the sellers that deliver for free); nothing is computed here but the bar's width
 * and that count. No card when the server says there is nothing to show.
 */
export function FreeDeliveryCard({ view }: { readonly view: CartView }) {
  const perSeller = view.sellerFreeDelivery;
  if (view.freeDelivery === null && perSeller !== null && perSeller.length > 0) {
    // One seller: its own bar is the whole story, so the card says it the whole-cart way.
    if (view.groups.length === 1 && perSeller.length === 1) {
      return <ProgressCard free={perSeller[0]!} single />;
    }
    return <SellersFreeCard view={view} />;
  }
  const free = view.freeDelivery;
  if (free === null) return null;
  return <ProgressCard free={free} />;
}

/** How far along the bar is, 0 to 100; full once reached. Only the bar's width is worked out here. */
export function shareOf(free: FreeDelivery): number {
  if (free.reached) return 100;
  return Math.max(
    0,
    Math.min(
      100,
      Math.round(((free.threshold.amount - free.remaining.amount) * 100) / free.threshold.amount),
    ),
  );
}

function ProgressCard({
  free,
  single = false,
}: {
  readonly free: FreeDelivery;
  /** The per-seller mode with one seller: the notes speak of that seller. */
  readonly single?: boolean;
}) {
  const t = useTranslations('cart');
  const locale = useLocale();
  const share = shareOf(free);
  return (
    <div className={free.reached ? 'fdc on' : 'fdc'} role="status">
      <p>
        <Icon name={free.reached ? 'check' : 'truck'} />
        <span>
          <b>
            {free.reached
              ? t('free-delivery-reached')
              : t('free-delivery-left', { amount: formatMoney(free.remaining, locale) })}
          </b>
          <small>
            {free.reached
              ? t(single ? 'free-delivery-seller-reached-note' : 'free-delivery-reached-note')
              : t(single ? 'free-delivery-seller-add' : 'free-delivery-add')}
          </small>
        </span>
      </p>
      <i aria-hidden="true" style={{ ['--v' as string]: `${share}%` }} />
    </div>
  );
}

/**
 * The per-seller mode's card at the top of the summary: how many of the order's sellers deliver
 * for free, with one dot per seller (filled once that seller's delivery is free). Each seller's own
 * bar sits under its name.
 */
function SellersFreeCard({ view }: { readonly view: CartView }) {
  const t = useTranslations('cart');
  const entries = view.sellerFreeDelivery ?? [];
  const free = entries.filter((entry) => entry.reached).length;
  const all = free === entries.length;
  return (
    <div className={all ? 'fdc fds on' : 'fdc fds'} role="status">
      <p>
        <Icon name={all ? 'check' : 'truck'} />
        <span>
          <b>{t('free-delivery-sellers', { free, count: entries.length })}</b>
        </span>
        <span className="fdd" aria-hidden="true">
          {entries.map((entry) => (
            <i key={entry.sellerId} className={entry.reached ? 'on' : undefined} />
          ))}
        </span>
      </p>
    </div>
  );
}

/**
 * One seller's thin free-delivery bar under its name (the per-seller mode): what is still to add
 * from this seller, or that its delivery is free. The amounts are the server's.
 */
export function SellerFreeBar({ free }: { readonly free: FreeDelivery }) {
  const t = useTranslations('cart');
  const locale = useLocale();
  return (
    <div className={free.reached ? 'sfb on' : 'sfb'} role="status">
      <p>
        <Icon name={free.reached ? 'check' : 'truck'} />
        {free.reached
          ? t('free-delivery-seller-reached')
          : t('free-delivery-left', { amount: formatMoney(free.remaining, locale) })}
      </p>
      <i aria-hidden="true" style={{ ['--v' as string]: `${shareOf(free)}%` }} />
    </div>
  );
}

/** The two reassurance lines under the summary. */
export function TrustLines({ sellerCount }: { readonly sellerCount: number }) {
  const t = useTranslations('cart');
  return (
    <div className="ctr">
      <span>
        <Icon name="lock" />
        {t('trust-card')}
      </span>
      {sellerCount >= 2 ? (
        <span>
          <Icon name="truck" />
          {t('trust-split', { count: sellerCount })}
        </span>
      ) : null}
    </div>
  );
}

/** The DOM id of a seller's part on the cart page; the blocked-seller links scroll to it. */
export const groupAnchor = (sellerId: string) => `seller-${sellerId}`;
