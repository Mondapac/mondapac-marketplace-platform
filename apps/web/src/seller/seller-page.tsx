'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';
import { arrowInReadingOrder } from '../i18n/locale.ts';
import type { ListingSettings } from '../catalog/listing-settings.ts';
import { useStoreHours } from '../store-hours/use-store-hours.ts';
import type { SellerShop } from '../storefront/types.ts';
import { AboutPane, CertificatesPane } from './seller-panes.tsx';
import { ProductsPane } from './seller-products.tsx';
import { StoreOffersPane } from './store-offers-pane.tsx';
import { StoreProductsPane } from './store-products-pane.tsx';
import { SellerHead } from './seller-head.tsx';

// The seller page (approved design v9, `/s/<slug>`): the header card, then the Products, Offers
// (only when the store has offers), About and Certificates tabs. No breadcrumb on this page (john).

const ALL_TABS = ['products', 'offers', 'about', 'certificates'] as const;
type Tab = (typeof ALL_TABS)[number];

export function SellerPage({
  shop,
  ratingsShown,
  backToCheckout = false,
  listing,
  belowHeader,
}: {
  readonly shop: SellerShop;
  readonly ratingsShown: boolean;
  /** Opened from the checkout summary (`?from=checkout`): shows the way back at the top. */
  readonly backToCheckout?: boolean;
  /** How a real store's Products tab loads more, and the last page it holds. */
  readonly listing?: { readonly settings: ListingSettings; readonly through: number };
  /** The showcases of the page's below-header slot (showcases phase 4), drawn by the route. */
  readonly belowHeader?: ReactNode;
}) {
  const t = useTranslations('seller');
  // `failed`: the server had no answer in time, so the page asks; absent: there is nothing to ask.
  const { [shop.sellerId?.toLowerCase() ?? '']: hours } = useStoreHours(
    [shop.sellerId],
    shop.hours === 'failed' ? undefined : (shop.hours ?? null),
  );
  // A part the seller read does not know yet has no tab (never "no products" or "no certificates").
  const { products, storeProducts, certificates, offers } = shop;
  const tabs = ALL_TABS.filter(
    (key) =>
      (key !== 'products' || products !== undefined || storeProducts !== undefined) &&
      (key !== 'offers' || offers !== undefined) &&
      (key !== 'certificates' || certificates !== undefined),
  );
  const [tab, setTab] = useState<Tab>(tabs[0] ?? 'about');
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const label = (key: Tab) =>
    key === 'products'
      ? products === undefined
        ? t('products-tab-plain')
        : t('products-tab', { count: products.length })
      : t(`${key}-tab`);

  // Arrow keys, Home and End move between the tabs and select them (automatic activation).
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.indexOf(tab);
    const key = arrowInReadingOrder(event);
    const next =
      key === 'ArrowRight'
        ? (at + 1) % tabs.length
        : key === 'ArrowLeft'
          ? (at - 1 + tabs.length) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : -1;
    if (next < 0) return;
    event.preventDefault();
    setTab(tabs[next]!);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };

  const pane =
    tab === 'products' && products !== undefined ? (
      <ProductsPane shop={{ ...shop, products, categories: shop.categories ?? [] }} />
    ) : tab === 'products' && storeProducts !== undefined ? (
      <StoreProductsPane shop={shop} products={storeProducts} listing={listing} />
    ) : tab === 'offers' && offers !== undefined ? (
      <StoreOffersPane shop={shop} offers={offers} />
    ) : tab === 'certificates' && certificates !== undefined ? (
      <CertificatesPane shop={shop} certificates={certificates} />
    ) : (
      <AboutPane shop={shop} hours={hours} />
    );

  return (
    <>
      {backToCheckout ? (
        // A fixed target: the query only says that the buyer came from checkout, never where to go.
        <Link className="bkck" href="/checkout">
          <Icon name="chevl" />
          {t('back-to-checkout')}
        </Link>
      ) : null}
      <div className="shop">
        <SellerHead shop={shop} ratingsShown={ratingsShown} hours={hours} />
        {belowHeader}
        {tabs.length === 1 ? (
          // One part known: a heading, not a tab bar with a single tab.
          <section className="shop-panel" aria-labelledby={`${id}-${tab}`}>
            <h2 className="shop-sec" id={`${id}-${tab}`}>
              {label(tab)}
            </h2>
            {pane}
          </section>
        ) : (
          <>
            <div
              className="shop-tabs"
              role="tablist"
              aria-label={t('sections')}
              ref={list}
              onKeyDown={onKey}
            >
              {tabs.map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  id={`${id}-${key}`}
                  aria-selected={tab === key}
                  aria-controls={`${id}-panel`}
                  tabIndex={tab === key ? 0 : -1}
                  onClick={() => setTab(key)}
                >
                  {label(key)}
                </button>
              ))}
            </div>
            <div
              className="shop-panel"
              role="tabpanel"
              id={`${id}-panel`}
              aria-labelledby={`${id}-${tab}`}
              tabIndex={0}
            >
              {pane}
            </div>
          </>
        )}
      </div>
    </>
  );
}
