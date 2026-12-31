'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { EarnPoints } from '../account/rewards/earn-points.tsx';
import { Crumbs } from '../catalog/results.tsx';
import { CheckoutProgress } from '../checkout/progress.tsx';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { CartLinePackDate } from '../product/pack-date-line.tsx';
import { SellerLogo } from '../product/seller-logo.tsx';
import { sellerHref } from '../storefront/links.ts';
import type { FreeDelivery } from '../storefront/types.ts';
import { useStore, type StockChange } from '../shell/store-context.tsx';
import {
  goodsOf,
  shopGoodsOf,
  sellerFreeOf,
  type CartGroup,
  type CartGroupLine,
  type CartView,
} from './cart.ts';
import { useServerPricedView } from './cart-pricing.ts';
import {
  CartFoodNotice,
  LineFoodNote,
  useCartFoodCheck,
  type CartFoodCheck,
} from './cart-food.tsx';
import {
  DiscountBox,
  FreeDeliveryCard,
  ItemThumb,
  LineStepper,
  RemoveLine,
  SellerFreeBar,
  SellerGift,
  SummaryTotals,
  TrustLines,
  groupAnchor,
} from './cart-parts.tsx';
import { StoreStatus } from '../store-hours/store-hours-view.tsx';
import type { StoreHours } from '../store-hours/store-hours.ts';
import { useStoreHours } from '../store-hours/use-store-hours.ts';

// The cart page of the approved design: one card per seller (delivery window, minimum-order
// progress, lines, flat delivery fee) and a sticky order summary beside it from 1000px; under
// 1000px the summary follows the list and a sticky bar sits above the tab bar. Checkout is
// blocked while a seller is below its minimum order.

/** Scrolls a blocked seller's card into view. */
export function scrollToSeller(sellerId: string) {
  document
    .getElementById(groupAnchor(sellerId))
    ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/** `guest`: the request had no session cookie, so the page need not wait to know that. */
export function CartPage({ guest = false }: { readonly guest?: boolean }) {
  const t = useTranslations('cart');
  const tc = useTranslations('catalog');
  const locale = useLocale();
  const router = useRouter();
  const { customer, online, stockChanges, setStockChanges, whenCartSent, openingCheckout } =
    useStore();
  const view = useServerPricedView();
  const [notice, setNotice] = useState(true);
  const food = useCartFoodCheck(view);
  const hours = useStoreHours(view?.groups.map((g) => g.seller.id) ?? []);

  // The drawer's Checkout of a blocked cart lands here with the seller's anchor.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView({ block: 'center' });
  }, []);

  const checkout = () => {
    if (!view || !online) return;
    const [first] = view.blocked;
    if (first) scrollToSeller(first.seller.id);
    else whenCartSent(() => router.push('/checkout'));
  };
  const changed = view?.groups.flatMap((g) => g.lines).find((l) => l.item.addedAt) ?? null;
  const crumbs = <Crumbs trail={[{ label: tc('home'), href: '/' }]} current={t('title')} />;

  if (!view)
    return (
      <div className="cwrap">
        {crumbs}
        <div className="ctitle">
          <h1>{t('title')}</h1>
        </div>
        <StockNotice changes={stockChanges} onDismiss={() => setStockChanges(null)} />
        <UnavailableLines />
        <div className="cempty">
          <Icon name="bag" />
          <h2>{t('empty')}</h2>
          <p>{t('empty-body')}</p>
          {customer ? null : <p>{t('empty-guest')}</p>}
          <Link className="btn" href="/">
            {t('browse')}
          </Link>
        </div>
        <SavedForLater />
      </div>
    );

  return (
    <div className="cwrap">
      {crumbs}
      <div className="ctitle">
        <h1>{t('title')}</h1>
        <span>{t('summary-line', { count: view.count, sellers: view.groups.length })}</span>
      </div>
      <CheckoutProgress current="cart" signedIn={customer !== null} />
      <StockNotice changes={stockChanges} onDismiss={() => setStockChanges(null)} />
      <CartFoodNotice check={food} />
      {notice && changed?.item.addedAt ? (
        <div className="cnote" role="status">
          <Icon name="info" />
          <p>
            {t.rich('price-updated', {
              name: changed.item.name,
              price: formatMoney(changed.item.price, locale),
              was: formatMoney(changed.item.addedAt, locale),
              b: (chunks) => <b>{chunks}</b>,
            })}
          </p>
          <button type="button" onClick={() => setNotice(false)}>
            {t('dismiss')}
          </button>
        </div>
      ) : null}
      <div className="cgrid">
        <div className="clist">
          {view.groups.map((group) => (
            <SellerGroup
              key={group.seller.id}
              view={view}
              group={group}
              notice={notice}
              food={food}
              free={sellerFreeOf(view, group.seller.id)}
              hours={hours[group.seller.id.toLowerCase()]}
            />
          ))}
          <UnavailableLines />
          <SavedForLater />
        </div>
        <div className="cs stick">
          <h2>{t('summary')}</h2>
          <FreeDeliveryCard view={view} />
          <DiscountBox />
          <SummaryTotals view={view} />
          <SaveCartStrip guest={guest} />
          <CheckoutAction view={view} onCheckout={checkout} />
          <EarnPoints goods={goodsOf(view)} shops={shopGoodsOf(view)} place="cart" />
          <TrustLines sellerCount={view.groups.length} />
        </div>
      </div>
      <div className="cbar">
        <div className="num">
          <b>{formatMoney(view.total, locale)}</b>
          <small>{t('total-incl-bar')}</small>
        </div>
        <button
          className="btn ctl"
          type="button"
          aria-disabled={view.blocked.length > 0 || !online || undefined}
          aria-busy={openingCheckout || undefined}
          onClick={checkout}
        >
          {t('checkout')}
        </button>
      </div>
    </div>
  );
}

/**
 * A guest's way to keep the cart: the log-in dialog, saying why. A request without a session cookie
 * has it from the first paint, so Checkout below does not move; with one it waits for the session read,
 * so a signed-in buyer never sees it. After a log-in from here the strip says where the cart is now
 * and takes the focus its button had.
 */
function SaveCartStrip({ guest }: { readonly guest: boolean }) {
  const t = useTranslations('cart');
  const { customer, sessionReady, live, accountCart, loginOpen, setLoginOpen } = useStore();
  const [asked, setAsked] = useState(false);
  const saved = useRef<HTMLParagraphElement>(null);
  const signedIn = customer !== null;
  useEffect(() => {
    if (!asked || loginOpen) return;
    // The dialog closed: without a log-in the strip is as it was.
    if (!signedIn) setAsked(false);
    else if (document.activeElement === null || document.activeElement === document.body)
      saved.current?.focus({ preventScroll: true });
  }, [asked, loginOpen, signedIn]);
  if (signedIn ? !asked : !sessionReady && !guest) return null;
  if (signedIn)
    return (
      <p className="csave" role="status" ref={saved} tabIndex={-1}>
        <Icon name="check" />
        {/* The account's cart is read after the log-in: nothing is said of it before. */}
        <span>{t(!live || accountCart ? 'save-cart-done' : 'save-cart-in')}</span>
      </p>
    );
  return (
    <div className="csave">
      <Icon name="bag" />
      <span>{t('save-cart-hint')}</span>
      <button
        className="lnk"
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setAsked(true);
          setLoginOpen(true, { for: 'cart' });
        }}
      >
        {t('save-cart')}
      </button>
    </div>
  );
}

/** The blocked-seller message and the Checkout button of the summary. */
function CheckoutAction({
  view,
  onCheckout,
}: {
  readonly view: CartView;
  readonly onCheckout: () => void;
}) {
  const t = useTranslations('cart');
  const locale = useLocale();
  const { online, openingCheckout } = useStore();
  const [first] = view.blocked;
  return (
    <>
      {first ? (
        <div className="cblock" role="status">
          <b>{t('blocked-title')}</b>
          {view.blocked.map((g) => (
            <span key={g.seller.id}>
              {t('blocked-seller', {
                seller: g.seller.name,
                amount: formatMoney(g.shortfall, locale),
              })}
            </span>
          ))}
        </div>
      ) : null}
      <button
        className="btn wide ctl"
        type="button"
        aria-disabled={first || !online ? true : undefined}
        aria-busy={openingCheckout || undefined}
        onClick={onCheckout}
      >
        {t('checkout')}
      </button>
    </>
  );
}

function SellerGroup({
  view,
  group,
  notice,
  food,
  free,
  hours,
}: {
  readonly view: CartView;
  readonly group: CartGroup;
  readonly notice: boolean;
  /** The lines against the buyer's food preferences (DA4). */
  readonly food: CartFoodCheck;
  /** The per-seller mode: this seller's progress to free delivery, if the server sent one. */
  readonly free?: FreeDelivery | undefined;
  /** When the store is open, once it is known. */
  readonly hours?: StoreHours | undefined;
}) {
  const t = useTranslations('cart');
  const locale = useLocale();
  const money = (m: CartGroup['subtotal']) => formatMoney(m, locale);
  const { seller } = group;
  const minimum = seller.minimumOrder;
  const heading = `${groupAnchor(seller.id)}-title`;
  return (
    <section className="cg" id={groupAnchor(seller.id)} aria-labelledby={heading}>
      <header className="cgh">
        <SellerLogo logo={seller.logo} image={seller.logoImage} />
        <div>
          <h2 id={heading}>{seller.name}</h2>
          <StoreStatus hours={hours} ahead />
        </div>
        <ShopMore group={group} />
      </header>
      {/* One bar at a time: the minimum order until it is met, then free delivery from here. */}
      {free !== undefined && group.shortfall.amount === 0 ? (
        <SellerFreeBar free={free} />
      ) : minimum && minimum.amount > 0 ? (
        <div className={group.shortfall.amount > 0 ? 'cmin warn' : 'cmin ok'}>
          <p>
            <Icon name={group.shortfall.amount > 0 ? 'info' : 'check'} />
            {group.shortfall.amount > 0
              ? t('minimum-short', { amount: money(group.shortfall), minimum: money(minimum) })
              : t('minimum-reached', { minimum: money(minimum) })}
          </p>
          <i
            aria-hidden="true"
            style={{
              ['--v' as string]: `${Math.min(100, Math.round((group.subtotal.amount * 100) / minimum.amount))}%`,
            }}
          />
        </div>
      ) : null}
      <SellerGift view={view} sellerId={seller.id} />
      <ul className="cli">
        {group.lines.map((line) => (
          <li className="ci" key={line.id}>
            <ItemThumb item={line.item} />
            <div className="cin">
              <b>{line.item.name}</b>
              {line.item.lowStock === undefined ? null : (
                <span className="low">{t('only-left', { count: line.item.lowStock })}</span>
              )}
              <CartLinePackDate view={view} line={line} />
              {notice && line.item.addedAt ? (
                <span className="pn">{t('line-price-updated')}</span>
              ) : null}
              <LineFoodNote check={food} lineId={line.id} />
              <span className="cact">
                <RemoveLine line={line} />
                <SaveLine line={line} />
              </span>
            </div>
            <div className="cqp">
              <LineStepper line={line} />
              <div className="cpr num">
                <b>{money(line.total)}</b>
                <small>{t('each', { price: money(line.item.price) })}</small>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <div className="cgf">
        <span>
          <Icon name="truck" />
          {t('delivery-from-seller')}
        </span>
        <b className="num">
          {group.delivery ? money(group.delivery.total) : t('delivery-at-checkout')}
        </b>
      </div>
    </section>
  );
}

/**
 * The seller's "Shop more" button in the header of its card: the way to the store page. Below the
 * seller's minimum order it turns amber and says how much to add, so the one button does what the
 * red box's old link did. 44px tall; on a phone the words shrink to the arrow (or "+A$x").
 */
function ShopMore({ group }: { readonly group: CartGroup }) {
  const t = useTranslations('cart');
  const locale = useLocale();
  const { storeSlug, name } = group.seller;
  const href = sellerHref(storeSlug);
  if (href === undefined) return null;
  const short = group.shortfall.amount > 0;
  const amount = formatMoney(group.shortfall, locale);
  return (
    <Link
      className={short ? 'cgm warn' : 'cgm'}
      href={href}
      aria-label={
        short
          ? t('add-amount-from', { amount, seller: name })
          : t('shop-more-from', { seller: name })
      }
    >
      <span className="cgml">{short ? t('add-amount', { amount }) : t('shop-more')}</span>
      {short ? <span className="cgms">{t('add-amount-short', { amount })}</span> : null}
      <Icon name="chevr" />
    </Link>
  );
}

function SaveLine({ line }: { readonly line: CartGroupLine }) {
  const t = useTranslations('cart');
  const { saveForLater } = useStore();
  return (
    <button
      className="lnk"
      type="button"
      aria-label={t('save-item', { name: line.item.name })}
      onClick={() => saveForLater(line.id)}
    >
      {t('save-for-later')}
    </button>
  );
}

/**
 * Lines of the real cart that cannot be bought now (no longer listed, out of stock, the seller
 * cannot sell or has no delivery fee yet): not in the totals or the order, each with Remove.
 */
function UnavailableLines() {
  const t = useTranslations('cart');
  const { unavailable, removeUnavailable } = useStore();
  if (unavailable.length === 0) return null;
  return (
    <section className="svd" aria-labelledby="unavailable-title">
      <h2 id="unavailable-title">
        {t('unavailable-title')} <span>({unavailable.length})</span>
      </h2>
      <p className="legal">{t('unavailable-body')}</p>
      <ul className="cli">
        {unavailable.map((line) => {
          const name = line.name ?? t('unavailable-unnamed');
          return (
            <li className="ci" key={line.key}>
              <span className="cim" aria-hidden="true">
                <Icon name="grid" />
              </span>
              <div className="cin">
                <b>{name}</b>
                <button
                  className="lnk"
                  type="button"
                  aria-label={t('remove-item', { name })}
                  onClick={() => removeUnavailable(line.key)}
                >
                  {t('remove')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Items saved for later, under the sellers (and under the empty cart): not in the order or its
 * totals. Signed in they are kept in the account; a guest's stay in this browser.
 */
function SavedForLater() {
  const t = useTranslations('cart');
  const locale = useLocale();
  const { saved, cartSource, customer, moveToCart, removeSaved } = useStore();
  const items = saved.flatMap((id) => {
    const item = cartSource.items[id];
    return item ? [{ id, item }] : [];
  });
  if (items.length === 0) return null;
  return (
    <section className="svd" aria-labelledby="saved-title">
      <h2 id="saved-title">
        {t('saved-title')} <span>({items.length})</span>
      </h2>
      <p className="legal">{customer ? t('saved-account') : t('saved-guest')}</p>
      <ul className="cli">
        {items.map(({ id, item }) => (
          <li className="ci" key={id}>
            <ItemThumb item={item} />
            <div className="cin">
              <b>{item.name}</b>
              <span className="legal">
                {cartSource.sellers[item.sellerId]?.name ?? item.sellerName}
              </span>
              <button
                className="lnk"
                type="button"
                aria-label={t('remove-saved', { name: item.name })}
                onClick={() => removeSaved(id)}
              >
                {t('remove')}
              </button>
            </div>
            <div className="cqp">
              <div className="cpr num">
                <b>{formatMoney(item.price, locale)}</b>
              </div>
              <button
                className="btn ghost small"
                type="button"
                aria-label={t('move-item', { name: item.name })}
                onClick={() => moveToCart(id)}
              >
                {t('move-to-cart')}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What Pay lowered for stock at checkout, said again here where the buyer reviews the cart. */
function StockNotice({
  changes,
  onDismiss,
}: {
  readonly changes: readonly StockChange[] | null;
  readonly onDismiss: () => void;
}) {
  const t = useTranslations('checkout');
  const tc = useTranslations('cart');
  if (!changes || changes.length === 0) return null;
  return (
    <div className="cnote" role="status">
      <Icon name="info" />
      <p>
        <b>{t('notice-stock-title')}</b>{' '}
        {changes
          .map((c) =>
            c.now === 0
              ? t('notice-stock-gone', { item: c.item })
              : t('notice-stock-line', { item: c.item, was: c.was, now: c.now }),
          )
          .join(' ')}
      </p>
      <button type="button" onClick={onDismiss}>
        {tc('dismiss')}
      </button>
    </div>
  );
}
