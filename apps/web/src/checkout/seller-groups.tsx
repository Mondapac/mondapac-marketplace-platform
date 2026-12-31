import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useId } from 'react';
import { sellerFreeOf, type CartGroup, type CartView } from '../cart/cart.ts';
import { ItemThumb, SellerFreeBar, SellerGift } from '../cart/cart-parts.tsx';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { CartLinePackDate } from '../product/pack-date-line.tsx';
import { SellerLogo } from '../product/seller-logo.tsx';
import { useStore } from '../shell/store-context.tsx';
import { sellerHref } from '../storefront/links.ts';
import { FreeDeliveryCard } from '../cart/cart-parts.tsx';

/**
 * The order summary grouped by seller (multi-seller summary, part B): with two or more sellers a
 * band says so, and each seller gets a header, its lines, its delivery (method and fee, or a
 * prompt to choose one) and its subtotal. One seller shows no band and no header: the summary
 * reads as before. `delivery` is false for the guest, who has no delivery step yet.
 */
export function SellerGroups({
  view,
  delivery,
  photos,
}: {
  readonly view: CartView;
  readonly delivery: boolean;
  /** Desktop shows a photo per line; the folded summary does not. */
  readonly photos: boolean;
}) {
  const t = useTranslations('checkout');
  const locale = useLocale();
  const many = view.groups.length >= 2;
  const uid = useId();
  const money = (m: CartGroup['subtotal']) => formatMoney(m, locale);
  const { setLeftWith } = useStore();
  return (
    <div className="sgs">
      <FreeDeliveryCard view={view} />
      {many ? (
        <div className="sgband" role="note">
          <Icon name="store" />
          <span>
            <b>{t('sellers-band', { count: view.groups.length })}</b>
            <small>{t('sellers-band-note')}</small>
          </span>
        </div>
      ) : null}
      {view.groups.map((g) => {
        const own = sellerFreeOf(view, g.seller.id);
        // Free delivery for this seller: its own threshold met, or the whole cart's.
        const free = own?.reached === true || view.freeDelivery?.reached === true;
        return (
          <section
            key={g.seller.id}
            className="sgrp"
            aria-labelledby={many ? `${uid}-${g.seller.id}` : undefined}
          >
            {many ? (
              <SellerHeader
                group={g}
                titleId={`${uid}-${g.seller.id}`}
                items={g.lines.reduce((n, l) => n + l.quantity, 0)}
                onLeave={() => setLeftWith(view.total)}
              />
            ) : null}
            {many && own !== undefined ? <SellerFreeBar free={own} /> : null}
            <SellerGift view={view} sellerId={g.seller.id} />
            <ul className="sgl">
              {g.lines.map((l) => (
                <li key={l.id} className={photos ? 'ph' : undefined}>
                  {photos ? <ItemThumb item={l.item} /> : null}
                  <div>
                    <b>
                      {photos
                        ? l.item.name
                        : t('line', { quantity: l.quantity, name: l.item.name })}
                    </b>
                    {photos ? (
                      <small className="nw">{t('item-qty', { quantity: l.quantity })}</small>
                    ) : null}
                    <CartLinePackDate view={view} line={l} />
                  </div>
                  <span className="num">{money(l.total)}</span>
                </li>
              ))}
            </ul>
            {delivery || many ? (
              <dl className="sgf">
                {delivery ? (
                  <div className={g.delivery ? undefined : 'warn'}>
                    <dt>
                      <Icon name="truck" />
                      {g.delivery
                        ? t('seller-delivery', {
                            method: t('method-label', { method: g.delivery.method }),
                          })
                        : t('seller-delivery-choose')}
                    </dt>
                    {g.delivery === null ? null : free && g.delivery.total.amount > 0 ? (
                      <dd className="num">
                        <s>{money(g.delivery.total)}</s>{' '}
                        <span className="fr">{t('delivery-free')}</span>
                      </dd>
                    ) : (
                      <dd className="num">{money(g.delivery.total)}</dd>
                    )}
                  </div>
                ) : null}
                {many ? (
                  <div className="sub">
                    <dt>{t('seller-subtotal')}</dt>
                    <dd className="num">{money(g.subtotal)}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

/**
 * The seller's header in the summary: logo, name, item count and "Shop more", all one link to the
 * store page (48px tall) when the store has a published page, plain text when it has none. The
 * link opens in this tab with `?from=checkout`, so the store page can offer the way back.
 */
function SellerHeader({
  group,
  titleId,
  items,
  onLeave,
}: {
  readonly group: CartGroup;
  readonly titleId: string;
  readonly items: number;
  /** The link is followed: checkout remembers the total the buyer saw. */
  readonly onLeave: () => void;
}) {
  const t = useTranslations('checkout');
  const { seller } = group;
  const href = sellerHref(seller.storeSlug);
  const body = (
    <>
      <SellerLogo logo={seller.logo} image={seller.logoImage} />
      <div>
        <strong id={titleId}>{seller.name}</strong>
        <small>{t('summary-items', { count: items })}</small>
      </div>
    </>
  );
  if (href === undefined) return <header className="sgh">{body}</header>;
  return (
    <header className="sgh">
      <Link
        className="sgk"
        href={`${href}?from=checkout`}
        aria-label={t('shop-more-from', { seller: seller.name })}
        onClick={onLeave}
      >
        {body}
        <span className="sgm" aria-hidden="true">
          {t('shop-more')}
          <Icon name="chevr" />
        </span>
      </Link>
    </header>
  );
}
