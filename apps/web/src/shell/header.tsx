'use client';

import { useLocale, useTranslations } from 'next-intl';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useLogOut } from '../account/account-nav.ts';
import { useCartTotal } from '../cart/cart-pricing.ts';
import { deliverToLabel } from '../delivery/deliver-to.ts';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { useSearchSubmit } from '../search/search-focus.tsx';
import { headerSearchKey } from '../search/header-search-key.ts';
import { useSuggestBox } from '../search/suggest-box.tsx';
import type { SiteLogo } from '../storefront/site-logo.ts';
import type { DeliveryArea } from '../storefront/types.ts';
import type { MegaMenuAnswer } from '../storefront/mega-menu.ts';
import { LanguagePicker } from './language-picker.tsx';
import { Logo } from './logo.tsx';
import { MegaMenuBar } from './mega-menu-bar.tsx';
import { MEGA_DRAWER_ID, MegaMenuDrawer } from './mega-menu-drawer.tsx';
import { useStore } from './store-context.tsx';
import { useMegaMenu } from './use-mega-menu.ts';

const NO_LANGUAGES: readonly string[] = [];

export function Header({
  delivery,
  logo,
  megaMenu,
  languages = NO_LANGUAGES,
}: {
  readonly delivery: DeliveryArea;
  /** The admin's site logo; absent shows the built-in icon and store name. */
  readonly logo?: SiteLogo | undefined;
  /** The mega menu the server read for the first page. */
  readonly megaMenu?: MegaMenuAnswer | undefined;
  /** The rows of the language picker; none draws no picker. */
  readonly languages?: readonly string[];
}) {
  const t = useTranslations('header');
  const tm = useTranslations('mega-menu');
  const menu = useMegaMenu(megaMenu);
  const name = useTranslations('store')('name');
  const locale = useLocale();
  const {
    cart,
    customer,
    setLoginOpen,
    setAccountOpen,
    deliverTo,
    deliverGuess,
    deliverOpen,
    setDeliverOpen,
    setBrowseOpen,
    setSearchOpen,
    setCartOpen,
    megaDrawerOpen,
    setMegaDrawerOpen,
  } = useStore();
  const logOut = useLogOut();
  const area = deliverTo
    ? deliverToLabel(deliverTo)
    : deliverGuess
      ? // The suburb only: the postcode does not fit at 320px; the modal shows it.
        t('near-guess', { place: deliverGuess.suburb })
      : (delivery.label ?? t('choose-area'));
  const cartButton = useCartButton();
  const { count, total } = useCartTotal();
  const totalText = total ? formatMoney(total, locale) : '';
  const ref = useRef<HTMLElement>(null);
  // On the results page the box keeps the words searched for.
  const searched = useSearchParams()?.get('q') ?? '';
  const pathname = usePathname();
  const query = pathname === '/search' ? searched : '';

  // The header's height drives the sticky offset of the side rail.
  useEffect(() => {
    const header = ref.current;
    if (!header || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const set = () => root.style.setProperty('--sf-header-height', `${header.offsetHeight}px`);
    set();
    const observer = new ResizeObserver(set);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  return (
    <header className="top" ref={ref}>
      {/* `data-menu` and `data-lang`: the delivery pill makes room for the Menu button
          (mega-menu.css) and for the language picker (language-picker.css). */}
      <div
        className="top-in"
        data-menu={menu === null ? undefined : ''}
        data-lang={languages.length === 0 ? undefined : ''}
      >
        <div className="lead">
          {menu === null ? null : (
            // Phone and tablet only: hidden from 900px by the sheet, where the bar is drawn.
            <button
              className="iconbtn mm-open"
              type="button"
              aria-label={tm('menu')}
              aria-haspopup="dialog"
              aria-expanded={megaDrawerOpen}
              aria-controls={MEGA_DRAWER_ID}
              onClick={() => {
                setBrowseOpen(false);
                setSearchOpen(false);
                setCartOpen(false);
                setLoginOpen(false);
                setAccountOpen(false);
                setDeliverOpen(false);
                setMegaDrawerOpen(true);
              }}
            >
              <Icon name="menu" />
            </button>
          )}
          <Logo name={name} href="/" logo={logo} place="header" />
        </div>
        <HeaderSearch
          key={headerSearchKey(pathname, query)}
          query={query}
          label={t('search')}
          placeholder={t('search-placeholder')}
        />
        <div className="acts">
          <button
            className="deliver"
            type="button"
            aria-label={t('change-area', { area })}
            aria-haspopup="dialog"
            aria-expanded={deliverOpen}
            onClick={() => {
              setBrowseOpen(false);
              setSearchOpen(false);
              setCartOpen(false);
              setLoginOpen(false);
              setAccountOpen(false);
              setDeliverOpen(true);
            }}
          >
            <Icon name="pin" />
            <span className="dt">
              <small>{t('deliver-to')}</small>
              <b>{area}</b>
            </span>
            <span className="dc">
              <Icon name="chevd" />
            </span>
          </button>
          {languages.length === 0 ? null : <LanguagePicker languages={languages} />}
          {customer ? (
            <button className="login" type="button" aria-label={t('log-out')} onClick={logOut}>
              <Icon name="out" />
              <span className="lt">{t('log-out')}</span>
            </button>
          ) : (
            <button
              className="login"
              type="button"
              aria-label={t('log-in')}
              aria-haspopup="dialog"
              onClick={() => setLoginOpen(true)}
            >
              <Icon name="user" />
              <span className="lt">{t('log-in')}</span>
            </button>
          )}
          <button
            className="cartpill"
            type="button"
            aria-label={t('cart', { count, total: totalText })}
            {...cartButton}
          >
            <span className="cn">
              <Icon name="bag" />
              <span className="cb num" aria-hidden="true">
                {count}
              </span>
            </span>
            <span className="ct num" aria-hidden="true">
              {total ? totalText : formatMoney({ amount: 0, currency: currencyOf(cart) }, locale)}
            </span>
          </button>
        </div>
      </div>
      {/* Inside the measured header, so the side menu starts below the bar. */}
      {menu === null ? null : (
        <>
          <MegaMenuBar key={`${menu.id}.${menu.version}`} menu={menu} />
          <MegaMenuDrawer key={`drawer.${menu.id}.${menu.version}`} menu={menu} />
        </>
      )}
    </header>
  );
}

/**
 * The props of a cart button (header pill, Cart tab): it opens the cart drawer, and does nothing
 * on the cart page itself.
 */
export function useCartButton() {
  const { cartOpen, setCartOpen, setBrowseOpen, setSearchOpen } = useStore();
  const onCartPage = usePathname() === '/cart';
  if (onCartPage) return { 'aria-current': 'page' as const };
  return {
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': cartOpen,
    'aria-controls': 'cart-drawer',
    onClick: () => {
      setBrowseOpen(false);
      setSearchOpen(false);
      setCartOpen(!cartOpen);
    },
  };
}

function currencyOf(cart: ReturnType<typeof useStore>['cart']): string {
  return Object.values(cart)[0]?.unitPrice.currency ?? 'AUD';
}

/** The header's search box with its suggestions; it starts again when the searched words change. */
function HeaderSearch({
  query,
  label,
  placeholder,
}: {
  readonly query: string;
  readonly label: string;
  readonly placeholder: string;
}) {
  const onSearch = useSearchSubmit();
  const box = useSuggestBox({ initial: query });
  return (
    <form className="search" role="search" action="/search" onSubmit={onSearch}>
      <Icon name="search" />
      <input
        type="search"
        name="q"
        aria-label={label}
        placeholder={placeholder}
        maxLength={100}
        {...box.inputProps}
      />
      <button className="go" type="submit" aria-label={label}>
        <Icon name="search" />
      </button>
      {box.panel}
    </form>
  );
}
