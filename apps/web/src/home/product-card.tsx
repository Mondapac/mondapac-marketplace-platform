import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { CertificationSeal } from '../certification/certification-seal.tsx';
import { formatMoney } from '../format/money.ts';
import { CategoryArt } from '../icons/category-icon.tsx';
import { CardStars } from '../reviews/card-stars.tsx';
import { PackDateLine } from '../product/pack-date-line.tsx';
import { productHref, productQuery } from '../storefront/links.ts';
import { averageOf } from '../reviews/reviews-model.ts';
import { Stars } from '../reviews/stars.tsx';
import type { ShelfCard, ShowcaseCard, ShowcaseCardOptions } from '../storefront/types.ts';
import { AddControl } from './add-control.tsx';
import { CardPhoto } from './card-photo.tsx';
import { ShowcaseTimer } from './showcase-timer.tsx';

/** The whole percent a special saves, rounded down so a card never claims more than it saves. */
export function percentOff(product: ShelfCard): number | undefined {
  const { price, wasPrice } = product;
  if (price === undefined || wasPrice === undefined || wasPrice.amount <= price.amount)
    return undefined;
  const percent = Math.floor(((wasPrice.amount - price.amount) * 100) / wasPrice.amount);
  return percent >= 1 ? percent : undefined;
}

/** The page a card opens (the same for a shelf, a showcase and a ranked row). */
export function cardHref(product: ShelfCard, sellerId?: string): string {
  return `${productHref(product.id, product.name)}${productQuery({
    variantId: product.variantId,
    sellerId,
    offerSellerId: product.sellerId,
  })}`;
}

export function ProductCard({
  product,
  sellerId,
  showcase,
}: {
  readonly product: ShelfCard | ShowcaseCard;
  /**
   * Set by a showcase: its card switches. The card then shows the percent off (when the was-price
   * rule gave a regular price), the time left of the special's real end, the average rating the
   * showcase carried and the add button only as the switches say.
   */
  readonly showcase?: ShowcaseCardOptions | undefined;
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
  const href = cardHref(product, sellerId);
  const extra: ShowcaseCard = product;
  const percent = showcase?.discountBadge === true ? percentOff(product) : undefined;
  const showBadge = special && (showcase === undefined || showcase.discountBadge);
  const rating = extra.rating;
  return (
    <article className="pc">
      <div className="tile">
        {product.imageUrl ? (
          <CardPhoto src={product.imageUrl} category={product.category} set={product.imageSet} />
        ) : (
          <CategoryArt code={product.category} />
        )}
        {showBadge ? (
          <span className="badge">
            {percent === undefined ? (
              t('special-price')
            ) : (
              <bdi>{t('percent-off', { percent })}</bdi>
            )}
          </span>
        ) : null}
        {product.certifications.length === 0 ? null : (
          // One seal per certificate type the Offer holds (halal, vegan, ...), stacked in a corner.
          <span className="seals">
            {product.certifications.map((badge) => (
              <CertificationSeal key={badge.type} badge={badge} />
            ))}
          </span>
        )}
        {price === undefined || showcase?.addToCart === false ? null : (
          <AddControl product={{ ...product, price }} href={href} />
        )}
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
          <PackDateLine packDate={product.packDate} />
          {showcase?.timeLeft === true && extra.specialEndsAt !== undefined ? (
            <ShowcaseTimer
              endsAt={extra.specialEndsAt}
              serverNow={showcase.serverNow}
              timeZone={showcase.timeZone}
            />
          ) : null}
        </>
      )}
      {/* The name's own direction: the dots of a cut name stand at its end, also on a right-to-left page. */}
      <h3 className="nm" dir="auto">
        {/* Not prefetched: a list shows dozens of cards, and each product page is many API reads. */}
        <Link href={href} prefetch={false}>
          {product.name}
        </Link>
      </h3>
      {product.sellerName === '' ? null : <div className="by">{product.sellerName}</div>}
      {showcase === undefined ? (
        <CardStars productId={product.id} />
      ) : showcase.rating && rating !== undefined ? (
        <ShowcaseStars average={rating.average} count={rating.count} />
      ) : null}
      {product.lowStock !== undefined ? (
        <div className="low">{t('only-left', { count: product.lowStock })}</div>
      ) : null}
    </article>
  );
}

/** The rating line of a showcase card, from the average the showcase carried. */
function ShowcaseStars({ average, count }: { readonly average: number; readonly count: number }) {
  const t = useTranslations('reviews');
  const locale = useLocale();
  const times100 = Math.round(average * 100);
  const text = averageOf(times100, locale);
  return (
    <div className="rv-cardline">
      <Stars value={times100 / 100} label={t('average-label', { average: text })} />
      <span className="num" aria-label={t('card-count', { count })}>
        {text} ({count})
      </span>
    </div>
  );
}
