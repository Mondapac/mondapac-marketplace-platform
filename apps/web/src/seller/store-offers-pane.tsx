import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { ProductCard } from '../home/product-card.tsx';
import { Icon } from '../icons/icon.tsx';
import { offersHref } from '../offers/offers-filter.ts';
import { StoreOfferLines } from '../offers/store-offer-lines.tsx';
import type { StoreOffers } from '../storefront/offers.ts';
import type { SellerShop } from '../storefront/types.ts';

// The Offers tab of a real store (marketing plan PR 2.6): its own offers as lines, then its products
// that cost less now, the first ones; the rest are on the Offers page, filtered to the store. The
// tab is there only when the store has an offer.

export function StoreOffersPane({
  shop,
  offers,
}: {
  readonly shop: SellerShop;
  readonly offers: StoreOffers;
}) {
  const t = useTranslations('seller');
  const { lines, items, hasMore } = offers;
  return (
    <div className="offers">
      <StoreOfferLines lines={lines} title={t('offers-lines')} withStore={false} />
      {items.length === 0 ? null : (
        <section className="offers-items" aria-labelledby="store-offers-items">
          <h2 id="store-offers-items">{t('offers-products')}</h2>
          <div className="shop-grid">
            {items.map((product) => (
              <ProductCard key={product.id} product={product} sellerId={shop.sellerId ?? shop.id} />
            ))}
          </div>
          {hasMore ? (
            <Link className="offers-stores" href={offersHref({ store: shop.id })}>
              {t('offers-all')}
              <Icon name="chevr" />
            </Link>
          ) : null}
        </section>
      )}
    </div>
  );
}
