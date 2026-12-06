import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { CertificationSeal } from '../certification/certification-seal.tsx';
import { formatMoney } from '../format/money.ts';
import { CategoryArt } from '../icons/category-icon.tsx';
import { CardStars } from '../reviews/card-stars.tsx';
import { productHref, productQuery } from '../storefront/links.ts';
import type { ShelfCard } from '../storefront/types.ts';
import { AddControl } from './add-control.tsx';
import { CardPhoto } from './card-photo.tsx';

export function ProductCard({
  product,
  sellerId,
}: {
  readonly product: ShelfCard;
  /**
   * The store the card is listed in: the product page then opens on this seller's offer. Without
   * it, the card opens on the seller of the Offer it shows (the card's own `sellerId`, `?o=`).
   */
  readonly sellerId?: string | undefined;
}) {
  const t = useTranslations('home');
  const locale = useLocale();
  // A special in force (the specials shelf), with or without a "was" price the rule allows.
  const special = product.onSpecial === true || product.wasPrice !== undefined;
  const { price } = product;
  // A search result a filter narrowed to one variant opens on it (variants V8).
  const href = `${productHref(product.id, product.name)}${productQuery({
    variantId: product.variantId,
    sellerId,
    offerSellerId: product.sellerId,
  })}`;
  return (
    <article className="pc">
      <div className="tile">
        {product.imageUrl ? (
          <CardPhoto src={product.imageUrl} category={product.category} set={product.imageSet} />
        ) : (
          <CategoryArt code={product.category} />
        )}
        {special ? <span className="badge">{t('special-price')}</span> : null}
        {product.certifications.length === 0 ? null : (
          // One seal per certificate type the Offer holds (halal, vegan, ...), stacked in a corner.
          <span className="seals">
            {product.certifications.map((badge) => (
              <CertificationSeal key={badge.type} badge={badge} />
            ))}
          </span>
        )}
        {price === undefined ? null : <AddControl product={{ ...product, price }} href={href} />}
      </div>
      {price === undefined ? null : (
        <>
          <div className="pr num">
            <b className={special ? 'sp' : undefined}>
              {product.priceFrom === true
                ? t('price-from', { price: formatMoney(price, locale) })
                : formatMoney(price, locale)}
            </b>
            {product.wasPrice ? (
              <s>
                <span className="sr-only">{t('regular-price')}</span>
                {formatMoney(product.wasPrice, locale)}
              </s>
            ) : null}
          </div>
          <div className="gst">{t('including-gst')}</div>
        </>
      )}
      <h3 className="nm">
        <Link href={href}>
          <bdi>{product.name}</bdi>
        </Link>
      </h3>
      {product.sellerName === '' ? null : <div className="by">{product.sellerName}</div>}
      <CardStars productId={product.id} />
      {product.lowStock !== undefined ? (
        <div className="low">{t('only-left', { count: product.lowStock })}</div>
      ) : null}
    </article>
  );
}
