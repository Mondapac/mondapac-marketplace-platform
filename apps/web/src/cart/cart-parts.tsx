'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import * as api from '../account/customer-api.ts';
import { formatMoney } from '../format/money.ts';
import { checkLoaded } from '../icons/check-loaded.ts';
import { CategoryArt } from '../icons/category-icon.tsx';
import { isolate, ltr } from '../i18n/bidi.ts';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import { productHref, productQuery } from '../storefront/links.ts';
import type {
  Money,
  AppliedDiscount,
  CartCoupon,
  DiscountCodeAnswer,
  DiscountLine,
  FreeDelivery,
} from '../storefront/types.ts';
import type { CartGroupLine, CartView, CreditSplit } from './cart.ts';
import { CouponList, useCouponTitle } from './coupon-list.tsx';
import { isCouponReference, mayStillWork } from './discount-code.ts';

// Pieces the cart drawer, the cart page and checkout share.

/**
 * A line's photo, or its department's illustration when there is none or the photo cannot be
 * loaded (BUG-F12: a broken-image icon in the order summary).
 */
export function ItemThumb({
  item,
}: {
  readonly item: { readonly imageUrl?: string | undefined; readonly category: string };
}) {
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
          ref={(el) => checkLoaded(el, () => setBroken(item.imageUrl ?? null))}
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
  credit = null,
}: {
  readonly view: CartView;
  readonly discountCode?: string | null | undefined;
  /** Checkout with store credit: how much of the total it pays, and what is left for the card. */
  readonly credit?: CreditSplit | null;
  /** Checkout: the delivery prices are still being asked (a placeholder shows). */
  readonly deliveryLoading?: boolean;
  /** Checkout with several sellers: shows how many deliveries are chosen, and "Total so far". */
  readonly progress?: boolean;
}) {
  const t = useTranslations('cart');
  const locale = useLocale();
  const { discount } = useStore();
  // A code the server refused names no discount.
  const kept = discount?.answer?.status === 'refused' ? null : discount?.code;
  const code = discountCode === undefined ? kept : discountCode;
  const money = (m: CartView['total']) => formatMoney(m, locale);
  // The minus sign stays in front of the amount on a right-to-left page too.
  const less = (m: CartView['total']) => ltr(`−${money(m)}`, locale);
  const discountName = (line: DiscountLine) => {
    if (line.kind === 'code' && isCouponReference(code)) return t('summary-discount-coupon');
    if (line.kind === 'code')
      return code ? t('summary-discount', { code: ltr(code, locale) }) : t('summary-discount-code');
    if (line.kind === 'first-order') return t('summary-discount-first-order');
    if (line.kind === 'delivery') return t('summary-discount-delivery');
    const seller = view.groups.find((group) => group.seller.id === line.sellerId)?.seller.name;
    if (line.kind === 'gift')
      return seller
        ? t('summary-discount-gift-seller', { seller: isolate(seller, locale) })
        : t('summary-discount-gift');
    return seller
      ? t('summary-discount-seller', { seller: isolate(seller, locale) })
      : t('summary-discount-offer');
  };
  return (
    <>
      <dl>
        <div>
          <dt>{t('summary-items', { count: view.count })}</dt>
          <dd className="num">{money(view.items)}</dd>
        </div>
        {/* Each discount the server names has its own line. Otherwise one line: a code's names
            the code; the discounts given without one show as Discounts. */}
        {view.discountLines.length > 0 ? (
          view.discountLines.map((line) => (
            <div className="dsc" key={`${line.kind}:${line.sellerId ?? ''}`}>
              <dt>{discountName(line)}</dt>
              <dd className="num">{less(line.amount)}</dd>
            </div>
          ))
        ) : view.discount.amount > 0 ? (
          <div className="dsc">
            <dt>
              {isCouponReference(code)
                ? t('summary-discount-coupon')
                : code
                  ? t('summary-discount', { code })
                  : t('summary-discounts')}
            </dt>
            <dd className="num">{less(view.discount)}</dd>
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
        {/* Store credit is a way to pay, not a discount: it stands under the total. */}
        {credit === null ? null : (
          <>
            <div>
              <dt>{t('summary-credit')}</dt>
              <dd className="num">{money(credit.used)}</dd>
            </div>
            {credit.card.amount === 0 ? null : (
              <div>
                <dt>{t('summary-card')}</dt>
                <dd className="num">{money(credit.card)}</dd>
              </div>
            )}
          </>
        )}
      </dl>
    </>
  );
}

/** The text of a refused code, or of a refused coupon. */
function useRefusalText(): (answer: DiscountCodeAnswer, coupon?: boolean) => string | null {
  const t = useTranslations('cart');
  const locale = useLocale();
  return (answer, coupon = false) =>
    answer.status === 'applied'
      ? null
      : coupon && answer.reason !== 'too-many-attempts'
        ? answer.reason === 'minimum-spend'
          ? t('coupon-refused-minimum-spend', { amount: formatMoney(answer.remaining, locale) })
          : t(`coupon-refused-${answer.reason}`)
        : answer.reason === 'minimum-spend'
          ? t('discount-refused-minimum-spend', { amount: formatMoney(answer.remaining, locale) })
          : t(`discount-refused-${answer.reason}`);
}

/**
 * The discount of the order: the buyer's own coupons (choosing one takes the place of the code; the
 * server takes one of either per order), and "Have a discount code?" in the order summary: one input and Apply (Enter works); a kept code is a
 * chip with Remove, and says why while it gives nothing. On the API the server checks the code (the
 * box then shows only for a signed-in buyer, once the server said codes can work here); on sample
 * data the source's sample list does. `startOpen` (checkout) shows the input at once; the input
 * takes the focus only when the buyer opened it. `answer` and `coupons` are newer than the
 * kept ones: from the checkout's own summary, which also knows the delivery.
 */
export function DiscountBox({
  startOpen = false,
  answer: newer = null,
  coupons: newerCoupons = null,
  folded = false,
}: {
  readonly startOpen?: boolean;
  readonly answer?: DiscountCodeAnswer | null;
  readonly coupons?: readonly CartCoupon[] | null;
  /** The phone's checkout: the coupons wait behind their number, above the address. */
  readonly folded?: boolean;
}) {
  const t = useTranslations('cart');
  const locale = useLocale();
  const refusalText = useRefusalText();
  const couponTitle = useCouponTitle();
  const {
    cartSource,
    discount,
    setDiscount,
    live,
    codesOn,
    coupons: storeCoupons,
    noteCodeAnswer,
    priceFailed,
    customer,
    deliverTo,
    online,
  } = useStore();
  const [open, setOpen] = useState(startOpen);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  /** Folded, or with a code or coupon in use, the coupons to choose from open with a button. */
  const [listOpen, setListOpen] = useState(false);
  /** The check of a typed code that still counts: choosing a coupon meanwhile ends it. */
  const lastCheck = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const chip = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  /** The heading of the coupons, or the button that opens them. */
  const couponsHead = useRef<HTMLElement>(null);
  /** Where the focus goes after the buyer's own action swapped the input and the chip. */
  const focusNext = useRef(false);
  const toCoupons = useRef(false);
  const id = useId();
  const kept = discount?.code ?? null;
  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    // After Remove the buyer is back at the coupons, when there are any; else at the code.
    const target = kept !== null ? chip : toCoupons.current ? couponsHead : open ? input : opener;
    toCoupons.current = false;
    target.current?.focus();
  }, [open, kept]);

  if (live && (customer === null || !codesOn)) return null;
  const coupons = live ? (newerCoupons ?? storeCoupons) : [];
  const choose = (coupon: CartCoupon) => {
    focusNext.current = true;
    lastCheck.current += 1;
    setChecking(false);
    setError(null);
    setCode('');
    setOpen(startOpen);
    setListOpen(false);
    // The server already priced it for this cart: its next summary confirms it, like any kept code.
    setDiscount({ code: coupon.use, percentOff: 0, coupon });
  };
  if (discount) {
    const answer = newer ?? discount.answer;
    const isCoupon = isCouponReference(discount.code);
    // Chosen from the list: not yet asked about, as a typed code was before it was kept.
    const chosen = isCoupon || discount.coupon !== undefined;
    const listed = coupons.find((coupon) => coupon.use === discount.code);
    const mine = listed ?? discount.coupon;
    const refused =
      chosen && priceFailed && newer === null
        ? t('coupon-failed')
        : answer === undefined
          ? null
          : answer.status === 'refused' &&
              listed?.outcome.status === 'refused' &&
              listed.outcome.reason === 'held'
            ? t('coupon-refused-held')
            : answer.status === 'refused' && answer.reason === 'minimum-spend' && mine?.limitedItems
              ? t('coupon-refused-minimum-spend-limited', {
                  amount: formatMoney(answer.remaining, locale),
                })
              : refusalText(answer, isCoupon);
    const waiting = chosen && refused === null && answer === undefined;
    const name = !isCoupon ? discount.code : mine ? couponTitle(mine) : t('coupon-unnamed');
    const rest = coupons.filter((coupon) => coupon.use !== discount.code);
    return (
      <div className="dbox">
        <div className="dcb" ref={chip} tabIndex={-1}>
          <span className={refused === null && !waiting ? 'dchip' : 'dchip off'}>
            <Icon name="tag" />
            <b>{isCoupon ? name : ltr(name, locale)}</b>{' '}
            {!live
              ? t('discount-applied', { percent: discount.percentOff })
              : answer?.status === 'applied' && refused === null
                ? t('discount-on')
                : null}
          </span>
          <button
            className="lnk"
            type="button"
            aria-label={
              isCoupon ? t('coupon-remove', { coupon: name }) : t('discount-remove', { code: name })
            }
            onClick={() => {
              focusNext.current = true;
              toCoupons.current = coupons.length > 0;
              setListOpen(false);
              setDiscount(null);
              setCode('');
              setOpen(startOpen);
            }}
          >
            {t('remove')}
          </button>
          <span className={refused === null ? 'dcw dcq' : 'dcw'} role="status">
            {refused ?? (waiting ? t('discount-checking') : chosen ? t('coupon-applied') : null)}
          </span>
        </div>
        {rest.length === 0 ? null : (
          <button
            className="lnk cpt"
            type="button"
            aria-expanded={listOpen}
            onClick={() => setListOpen(!listOpen)}
          >
            {t('coupon-others', { count: rest.length })}
          </button>
        )}
        {listOpen && rest.length > 0 ? (
          <CouponList coupons={rest} disabled={!online} onUse={choose} />
        ) : null}
      </div>
    );
  }
  const withCoupons = (code: ReactNode) => (
    <div className="dbox">
      {coupons.length === 0 ? null : folded ? (
        <button
          className="lnk cpt"
          ref={(node) => {
            couponsHead.current = node;
          }}
          type="button"
          aria-expanded={listOpen}
          onClick={() => setListOpen(!listOpen)}
        >
          {t('coupons-count', { count: coupons.length })}
        </button>
      ) : (
        <h3
          className="cph"
          tabIndex={-1}
          ref={(node) => {
            couponsHead.current = node;
          }}
        >
          {t('coupons-title')}
        </h3>
      )}
      {coupons.length > 0 && (listOpen || !folded) ? (
        <CouponList coupons={coupons} disabled={!online} onUse={choose} />
      ) : null}
      {code}
    </div>
  );
  if (!open)
    return withCoupons(
      <button
        className="lnk dcl"
        ref={opener}
        type="button"
        onClick={() => {
          focusNext.current = true;
          setOpen(true);
        }}
      >
        <Icon name="tag" />
        {t('discount-open')}
      </button>,
    );
  const keep = (applied: AppliedDiscount) => {
    focusNext.current = true;
    setError(null);
    setDiscount(applied);
    setOpen(startOpen);
  };
  /** Asks the server once; a code that may still work is kept, any other says why it is not. */
  const check = async (value: string) => {
    const asked = (lastCheck.current += 1);
    setChecking(true);
    setError(null);
    const result = await api
      .readCartSummary(deliverTo?.postcode, value)
      .catch((): { readonly kind: 'failed' } => ({ kind: 'failed' }));
    if (asked !== lastCheck.current) return;
    setChecking(false);
    if (result.kind === 'ok') {
      const { value: summary } = result;
      noteCodeAnswer(null, summary);
      // No answer to the code: codes were switched off meanwhile, and the box goes away.
      if (summary.code === null) return;
      if (mayStillWork(summary.code) && !isThrottled(summary.code))
        keep({ code: value, percentOff: 0, answer: summary.code });
      else setError(refusalText(summary.code));
      return;
    }
    setError(
      result.kind === 'throttled'
        ? t('discount-refused-too-many-attempts')
        : result.kind === 'invalid' && result.code === 'validation.failed'
          ? t('discount-refused-not-usable')
          : result.kind === 'invalid'
            ? t('discount-cart-first')
            : t('discount-failed'),
    );
  };
  return withCoupons(
    <form
      className="dcf"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (checking) return;
        const value = code.trim().toUpperCase();
        if (!value) setError(t('discount-empty'));
        else if (live) void check(value);
        else {
          const found = cartSource.sampleDiscounts[value];
          if (found) keep(found);
          else setError(t('discount-invalid'));
        }
      }}
    >
      <label htmlFor={id}>{t('discount-label')}</label>
      <div className="dcrow">
        <input
          id={id}
          ref={input}
          value={code}
          dir="ltr"
          maxLength={64}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-help`}
          onChange={(event) => setCode(event.target.value)}
        />
        <button
          className="btn small"
          type="submit"
          aria-disabled={checking || undefined}
          disabled={live && !online}
        >
          {checking ? t('discount-checking') : t('discount-apply')}
        </button>
      </div>
      {error ? (
        <span className="err" id={`${id}-help`} role="alert">
          {error}
        </span>
      ) : (
        // A code of the API may also take off the delivery; the sample's never does.
        <small id={`${id}-help`}>
          {!live ? t('discount-hint') : t(coupons.length > 0 ? 'coupon-one' : 'discount-one')}
        </small>
      )}
    </form>,
  );
}

const isThrottled = (answer: DiscountCodeAnswer): boolean =>
  answer.status === 'refused' && answer.reason === 'too-many-attempts';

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

/**
 * One seller's gift with purchase under its name: it is free in this cart, it is earned and only has
 * to be added (from its product page, where the buyer picks the size and sees the stock), or how much
 * more to spend for it. Everything is the server's answer.
 */
export function SellerGift({
  view,
  sellerId,
}: {
  readonly view: CartView;
  readonly sellerId: string;
}) {
  const t = useTranslations('cart');
  const locale = useLocale();
  const gift = view.gifts.find((entry) => entry.sellerId === sellerId);
  if (gift === undefined) return null;
  const { state, units, productId } = gift;
  const name = isolate(gift.productName, locale);
  const priceOf = (value: Money) => ltr(formatMoney(value, locale), locale);
  const amount = gift.remaining === null ? '' : priceOf(gift.remaining);
  const text =
    state === 'spend-more' && gift.selectedGoods ? 'gift-spend-more-selected' : `gift-${state}`;
  return (
    <div className={state === 'spend-more' ? 'sgift' : 'sgift on'}>
      <Icon name={state === 'given' ? 'check' : 'gift'} />
      <div>
        <p role="status">
          <b>{t(text, { name, units, amount })}</b>{' '}
          <small>
            {state === 'given'
              ? t('gift-given-note')
              : t('gift-price-note', { amount: priceOf(gift.maxPrice), units })}
          </small>
        </p>
        {state === 'earned' ? (
          <Link
            className="lnk"
            href={`${productHref(productId, gift.productName)}${productQuery({ sellerId })}`}
            prefetch={false}
          >
            {t('gift-add')}
          </Link>
        ) : null}
      </div>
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
