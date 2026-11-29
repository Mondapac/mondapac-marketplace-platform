import { useLocale, useTranslations } from 'next-intl';
import { useId } from 'react';
import type { CartGroup, CartView } from '../cart/cart.ts';
import { ItemThumb } from '../cart/cart-parts.tsx';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { SellerLogo } from '../product/seller-logo.tsx';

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
  return (
    <div className="sgs">
      {many ? (
        <div className="sgband" role="note">
          <Icon name="store" />
          <span>
            <b>{t('sellers-band', { count: view.groups.length })}</b>
            <small>{t('sellers-band-note')}</small>
          </span>
        </div>
      ) : null}
      {view.groups.map((g) => (
        <section
          key={g.seller.id}
          className="sgrp"
          aria-labelledby={many ? `${uid}-${g.seller.id}` : undefined}
        >
          {many ? (
            <header className="sgh">
              <SellerLogo logo={g.seller.logo} />
              <div>
                <strong id={`${uid}-${g.seller.id}`}>{g.seller.name}</strong>
                <small>
                  {t('summary-items', { count: g.lines.reduce((n, l) => n + l.quantity, 0) })}
                </small>
              </div>
            </header>
          ) : null}
          <ul className="sgl">
            {g.lines.map((l) => (
              <li key={l.id} className={photos ? 'ph' : undefined}>
                {photos ? <ItemThumb item={l.item} /> : null}
                <div>
                  <b>
                    {photos ? l.item.name : t('line', { quantity: l.quantity, name: l.item.name })}
                  </b>
                  {photos ? (
                    <small className="nw">{t('item-qty', { quantity: l.quantity })}</small>
                  ) : null}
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
                  {g.delivery ? <dd className="num">{money(g.delivery.total)}</dd> : null}
                </div>
              ) : null}
              {many ? (
                <div className="sub">
                  <dt>{t('seller-subtotal', { seller: g.seller.name })}</dt>
                  <dd className="num">{money(g.subtotal)}</dd>
                </div>
              ) : null}
            </dl>
          ) : null}
        </section>
      ))}
    </div>
  );
}
