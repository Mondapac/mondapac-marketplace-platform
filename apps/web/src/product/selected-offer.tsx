'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { EarnPoints } from '../account/rewards/earn-points.tsx';
import { sealArt } from '../certification/certification-seal.tsx';
import { formatDate } from '../format/date.ts';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { from } from '../shell/breakpoints.ts';
import { sellerHref } from '../storefront/links.ts';
import { defaultVariantOf, variantOfChoice } from '../storefront/variants.ts';
import type {
  CertificationBadge,
  ProductDetail,
  ProductOffer,
  ProductVariant,
} from '../storefront/types.ts';
import { BuyControl } from './buy-control.tsx';
import type { ProductFoodRead } from './food-facts.ts';
import { FoodMatchLine, useOwnFoodPreferences, type Preferences } from './food-match-line.tsx';
import type { FoodNames } from './food-section.tsx';
import { Gallery } from './gallery.tsx';
import { PackDateLine } from './pack-date-line.tsx';
import { SellerBlock } from './seller-card.tsx';
import { VariantPicker } from './variant-picker.tsx';

// The parts of the product page that follow the buyer's Variant choice. The page opens on one
// Variant (the `?v=` of the link, else the default); picking another swaps the price, the sellers,
// the certificates and the add-to-cart without leaving the page, and writes `?v=` to the address
// (the canonical link never carries it).

interface Selected {
  readonly product: ProductDetail;
  /** The Variant on show; absent for a product with one. */
  readonly variant: ProductVariant | undefined;
  readonly offer: ProductOffer;
  readonly others: readonly ProductOffer[];
  /** True when the offer on show is the one of the store the buyer came from (`?s=`, not `?o=`). */
  readonly fromStore: boolean;
  readonly select: (id: string) => void;
  /** The option chosen on each of the product's `variantTypes`; empty without them. */
  readonly choice: readonly string[];
  /** Chooses an option of one type, keeping the others. */
  readonly choose: (type: number, option: string) => void;
  /**
   * True when no Variant has the chosen options together: nothing is for sale until the buyer
   * changes one. `variant` and `offer` are still the last ones shown and must not be sold.
   */
  readonly unavailable: boolean;
  /** The page's food read and the buyer's own preferences, for the personal match line. */
  readonly food: ProductFoodRead;
  readonly foodNames: FoodNames | undefined;
  readonly preferences: Preferences | 'loading';
}

const SelectedContext = createContext<Selected | null>(null);

export function useSelected(): Selected {
  const value = useContext(SelectedContext);
  if (value === null) throw new Error('useSelected needs a SelectedOffer');
  return value;
}

/**
 * The offers with the store the buyer came from first, when it sells this Variant and has stock;
 * otherwise as given (lowest price first). The rest keep their order.
 */
function offersFor(
  offers: readonly [ProductOffer, ...ProductOffer[]],
  sellerId: string | undefined,
): [ProductOffer, ...ProductOffer[]] {
  const at =
    sellerId === undefined
      ? -1
      : offers.findIndex((o) => o.seller.id === sellerId && o.lowStock !== 0);
  if (at <= 0) return [...offers];
  const [first] = offers.slice(at, at + 1) as [ProductOffer];
  return [first, ...offers.filter((_, i) => i !== at)];
}

const HIDDEN_FOOD: ProductFoodRead = { kind: 'hidden' };

/** Keeps the chosen Variant of the page and shares it with the parts below. */
export function SelectedOffer({
  product,
  initialVariantId,
  initialSellerId,
  fromStoreLink = true,
  food = HIDDEN_FOOD,
  foodNames,
  children,
}: {
  readonly product: ProductDetail;
  /** The Variant named by `?v=`, already checked against the product's Variants. */
  readonly initialVariantId?: string | undefined;
  /** The seller named by `?s=` (or `?o=`), already checked against the product's sellers. */
  readonly initialSellerId?: string | undefined;
  /** False when the seller came from a product card (`?o=`): no "store you were browsing" note. */
  readonly fromStoreLink?: boolean;
  /** The page's food read; the personal match line shows only while it is not hidden. */
  readonly food?: ProductFoodRead;
  readonly foodNames?: FoodNames | undefined;
  readonly children: ReactNode;
}) {
  const preferences = useOwnFoodPreferences(food.kind !== 'hidden' && foodNames !== undefined);
  const [chosen, setChosen] = useState(initialVariantId);
  // Options picked together that no Variant has; undefined while a Variant is on show.
  const [unmatched, setUnmatched] = useState<readonly string[]>();
  const select = useCallback((id: string) => {
    setChosen(id);
    setUnmatched(undefined);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('v', id);
      window.history.replaceState(window.history.state, '', url);
    } catch {
      // An address that cannot be written is not worth failing the choice.
    }
  }, []);
  const value = useMemo((): Selected => {
    const variants = product.variants;
    const variant =
      variants === undefined
        ? undefined
        : (variants.find((v) => v.id === chosen) ?? defaultVariantOf(variants));
    const [offer, ...others] = offersFor(variant?.offers ?? product.offers, initialSellerId);
    const fromStore =
      fromStoreLink && initialSellerId !== undefined && offer.seller.id === initialSellerId;
    const choice = unmatched ?? variant?.choice ?? [];
    const choose = (type: number, option: string) => {
      const next = choice.map((code, i) => (i === type ? option : code));
      const match = variantOfChoice(variants ?? [], next);
      if (match === undefined) setUnmatched(next);
      else select(match.id);
    };
    const unavailable = unmatched !== undefined;
    return {
      product,
      variant,
      offer,
      others,
      fromStore,
      select,
      choice,
      choose,
      unavailable,
      food,
      foodNames,
      preferences,
    };
  }, [
    product,
    chosen,
    unmatched,
    initialSellerId,
    fromStoreLink,
    select,
    food,
    foodNames,
    preferences,
  ]);
  return <SelectedContext.Provider value={value}>{children}</SelectedContext.Provider>;
}

export function SelectedByline() {
  const t = useTranslations('product');
  const { product, offer } = useSelected();
  return (
    <>
      <p className="pby">
        {t.rich('by', {
          name: offer.seller.name,
          seller: (chunks) => {
            const href = sellerHref(offer.seller.slug);
            return href === undefined ? chunks : <Link href={href}>{chunks}</Link>;
          },
        })}
      </p>
      {product.brand === undefined ? null : (
        <p className="pbrand">
          {t.rich('brand', {
            name: product.brand.name,
            brand: (chunks) => (
              <Link href={`/brands/${encodeURIComponent(product.brand!.slug)}`}>{chunks}</Link>
            ),
          })}
        </p>
      )}
    </>
  );
}

export function SelectedGallery() {
  const { product, variant, offer } = useSelected();
  // A Variant that picked photos shows those, main photo first; else the product's photos.
  const picked = variant?.photoIndexes;
  const photos =
    picked === undefined ? product.photos : picked.flatMap((at) => product.photos[at] ?? []);
  const thumbs =
    picked === undefined || product.photoThumbs === undefined
      ? product.photoThumbs
      : picked.flatMap((at) => product.photoThumbs?.[at] ?? []);
  const sets =
    picked === undefined || product.photoSets === undefined
      ? product.photoSets
      : picked.flatMap((at) => product.photoSets?.[at] ?? []);
  const zooms =
    picked === undefined || product.photoZooms === undefined
      ? product.photoZooms
      : picked.flatMap((at) => product.photoZooms?.[at] ?? []);
  return (
    <Gallery
      // A new Variant starts on its first photo.
      key={picked === undefined ? 'product' : (variant?.id ?? 'product')}
      name={product.name}
      category={product.category}
      photos={photos}
      thumbs={thumbs}
      sets={sets}
      zooms={zooms}
      certifications={offer.certifications.filter((badge) => badge.sellerClaim !== true)}
      special={isSpecial(offer)}
      seller={<LightboxSeller />}
      buy={<LightboxBuy />}
    />
  );
}

/** The buyer's food match for the Offer on show, with the preferences the page read once. */
function SelectedFoodMatch({ only }: { readonly only?: 'clash' }) {
  const { food, foodNames, offer, preferences } = useSelected();
  return (
    <FoodMatchLine
      read={food}
      names={foodNames}
      offerId={offer.id}
      preferences={preferences}
      {...(only === undefined ? {} : { only })}
    />
  );
}

function LightboxSeller() {
  const t = useTranslations('product');
  const { offer, unavailable } = useSelected();
  if (unavailable) return null;
  const href = sellerHref(offer.seller.slug);
  return (
    <p>
      {t('sold-by')}{' '}
      <b>
        {href === undefined ? (
          <bdi>{offer.seller.name}</bdi>
        ) : (
          // In the place of the lightbox's own history entry, so Back returns to this page.
          <Link href={href} replace>
            <bdi>{offer.seller.name}</bdi>
          </Link>
        )}
      </b>
    </p>
  );
}

/** Below the desktop layout, or in a very low window, the lightbox has room for one line only. */
const ROOMY = `${from('desktop')} and (min-height: 480px)`;

/**
 * Price and Add to cart in the lightbox: the buy box's facts where there is room, else the buy
 * bar's. The Variant picker is not here, so the Variant on sale is named.
 */
function LightboxBuy() {
  const t = useTranslations('product');
  const locale = useLocale();
  const { offer, product, unavailable, variant } = useSelected();
  // Drawn only while the lightbox is open, so never on the server.
  const [roomy, setRoomy] = useState(
    () => typeof window.matchMedia !== 'function' || window.matchMedia(ROOMY).matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(ROOMY);
    const update = () => setRoomy(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const name = roomy ? null : (
    <small className="gzoom-what" aria-hidden="true">
      <bdi>{product.name}</bdi>
    </small>
  );
  if (unavailable)
    return (
      <div className={roomy ? 'gzoom-offer' : 'gzoom-offer bar'}>
        <div className="gzoom-facts">
          <div>
            {name}
            <small>{t('variant-choose-other')}</small>
          </div>
        </div>
        <div className="gzoom-act">
          <button className={`btn ${roomy ? 'wide' : 'bar'}`} type="button" disabled>
            {t('variant-unavailable')}
          </button>
        </div>
      </div>
    );
  const special = isSpecial(offer);
  return (
    <div className={roomy ? 'gzoom-offer' : 'gzoom-offer bar'}>
      {/* Only the facts scroll where they are higher than the window; the button always shows. */}
      <div className="gzoom-facts">
        <SelectedFoodMatch {...(roomy ? {} : { only: 'clash' as const })} />
        <div>
          {name}
          <div className="bprice num">
            {special && roomy ? <span className="badge">{t('special-price')}</span> : null}
            <b className={special ? 'sp' : undefined}>
              {special && !roomy ? <span className="sr-only">{t('special-price')}</span> : null}
              {formatMoney(offer.price, locale)}
            </b>
            {offer.wasPrice === undefined ? null : (
              <s>
                <span className="sr-only">{t('regular-price')}</span>
                {formatMoney(offer.wasPrice, locale)}
              </s>
            )}
          </div>
          <small className="gzoom-terms">
            {variant === undefined ? null : (
              <span className="gzoom-variant">{variantName(t, product, variant)} ·</span>
            )}{' '}
            <span>{t('including-gst')}</span>
          </small>
          <PackDateLine packDate={offer.packDate} limited={roomy} />
          {roomy && offer.lowStock !== undefined && offer.lowStock > 0 ? (
            <div className="low">{t('only-left', { count: offer.lowStock })}</div>
          ) : null}
        </div>
      </div>
      <div className="gzoom-act">
        <BuyControl offer={offer} variant={roomy ? 'wide' : 'bar'} replace />
      </div>
    </div>
  );
}

/** The chosen Variant in words, or its place among the options when it has no label. */
const variantName = (
  t: ReturnType<typeof useTranslations<'product'>>,
  product: ProductDetail,
  variant: ProductVariant,
): string => variant.label ?? t('variant-n', { n: (product.variants?.indexOf(variant) ?? 0) + 1 });

export function SelectedBuyBox() {
  const t = useTranslations('product');
  const { offer, others, fromStore, unavailable } = useSelected();
  // The picker keeps its place in the tree, so a choice never loses the focus or its message.
  return (
    <div className="bb">
      <VariantPicker />
      {unavailable ? (
        <div className="bctl">
          <button className="btn wide" type="button" disabled>
            {t('variant-unavailable')}
          </button>
        </div>
      ) : (
        <BuyBoxOf
          offer={offer}
          others={others}
          fromStore={fromStore}
          match={<SelectedFoodMatch />}
        />
      )}
    </div>
  );
}

export function SelectedCertificates() {
  const { offer, unavailable } = useSelected();
  return unavailable ? null : <CertificatesOf offer={offer} />;
}

/** A special or a sale in force, with or without an earlier price the rule allows to show. */
const isSpecial = (offer: ProductOffer): boolean =>
  offer.onSpecial === true || offer.wasPrice !== undefined;

export function SelectedOtherSellers() {
  const t = useTranslations('product');
  const locale = useLocale();
  const { others, unavailable } = useSelected();
  if (unavailable || others.length === 0) return null;
  return (
    <section className="sec" id="others" aria-labelledby="others-title">
      <h2 id="others-title">{t('other-sellers')}</h2>
      <div className="offs">
        {others.map((o) => (
          <div key={o.id} className="off">
            <div className="osl">
              <SellerBlock offer={o} placement="row" />
              {o.certifications.map((c) => (
                <span key={c.type} className={c.sellerClaim === true ? 'badge decl' : 'badge hl'}>
                  {c.sellerClaim === true ? t('declared-chip', { name: c.label }) : c.label}
                </span>
              ))}
            </div>
            {o.minimumOrder === undefined ? null : (
              <div className="ofa">
                <span>{o.minimumOrder}</span>
              </div>
            )}
            <div className="opr num">
              <b className={isSpecial(o) ? 'sp' : undefined}>
                {isSpecial(o) ? <span className="sr-only">{t('special-price')}</span> : null}
                {formatMoney(o.price, locale)}
              </b>
              {o.wasPrice === undefined ? null : (
                <s>
                  <span className="sr-only">{t('regular-price')}</span>
                  {formatMoney(o.wasPrice, locale)}
                </s>
              )}
              <small>{t('including-gst')}</small>
              <PackDateLine packDate={o.packDate} limited />
            </div>
            <BuyControl offer={o} variant="small" />
          </div>
        ))}
      </div>
    </section>
  );
}

/** The sticky buy bar of phone and tablet; it names the chosen Variant beside the price. */
export function SelectedBuyBar() {
  const t = useTranslations('product');
  const locale = useLocale();
  const { variant, product, offer, unavailable } = useSelected();
  if (unavailable)
    return (
      <div className="buybar">
        <small>{t('variant-choose-other')}</small>
        <button className="btn bar" type="button" disabled>
          {t('variant-unavailable')}
        </button>
      </div>
    );
  return (
    <div className="buybar">
      <div className="num">
        <b className={isSpecial(offer) ? 'sp' : undefined}>
          {isSpecial(offer) ? <span className="sr-only">{t('special-price')}</span> : null}
          {formatMoney(offer.price, locale)}
        </b>
        <PackDateLine packDate={offer.packDate} />
        <small>
          {variant === undefined ? null : (
            <>
              <bdi>{variantName(t, product, variant)}</bdi>
              {' · '}
            </>
          )}
          {t('including-gst')}
        </small>
      </div>
      <BuyControl offer={offer} variant="bar" />
    </div>
  );
}

function BuyBoxOf({
  offer,
  others,
  fromStore,
  match,
}: {
  readonly offer: ProductOffer;
  readonly others: readonly ProductOffer[];
  readonly fromStore: boolean;
  /** The buyer's food match line, between the price and the buy button. */
  readonly match?: ReactNode;
}) {
  const t = useTranslations('product');
  const locale = useLocale();
  const { product } = useSelected();
  const special = isSpecial(offer);
  const lowest = others.reduce<ProductOffer | undefined>(
    (low, o) => (low === undefined || o.price.amount < low.price.amount ? o : low),
    undefined,
  );
  return (
    <>
      {fromStore ? <p className="fromstore">{t('from-store')}</p> : null}
      <SellerBlock offer={offer} label={t('sold-by')} placement="box" />
      <div className="bprice num">
        {special ? <span className="badge">{t('special-price')}</span> : null}
        <b className={special ? 'sp' : undefined}>{formatMoney(offer.price, locale)}</b>
        {offer.wasPrice ? (
          <s>
            <span className="sr-only">{t('regular-price')}</span>
            {formatMoney(offer.wasPrice, locale)}
          </s>
        ) : null}
      </div>
      <div className="gst">{t('including-gst')}</div>
      <PackDateLine packDate={offer.packDate} limited />
      {offer.lowStock !== undefined && offer.lowStock > 0 ? (
        <div className="low">{t('only-left', { count: offer.lowStock })}</div>
      ) : null}
      {match}
      <div className="bctl">
        <BuyControl offer={offer} variant="wide" />
      </div>
      <EarnPoints
        goods={offer.price}
        shops={[{ sellerId: offer.seller.id, productId: product.id, amount: offer.price.amount }]}
        place="product"
      />
      {offer.minimumOrder === undefined ? null : (
        <ul className="bfacts">
          {offer.minimumOrder === undefined ? null : (
            <li>
              <Icon name="receipt" />
              <span>
                <b>{offer.minimumOrder}</b>
                <small>{t('shipping-note')}</small>
              </span>
            </li>
          )}
        </ul>
      )}
      {lowest ? (
        <a className="others" href="#others">
          {t(fromStore ? 'also-from-link' : 'other-sellers-link', {
            count: others.length,
            price: formatMoney(lowest.price, locale),
          })}
          <Icon name="chevr" />
        </a>
      ) : null}
    </>
  );
}

function CertificatesOf({ offer }: { readonly offer: ProductOffer }) {
  const t = useTranslations('product');
  if (offer.certifications.length === 0) return null;
  return (
    <section className="sec">
      <h2>{t('certificates')}</h2>
      <div className="certs">
        {offer.certifications.map((badge) => (
          <div key={badge.type} className="certbox">
            {badge.sellerClaim === true ? null : (
              <span className="cl" aria-hidden="true">
                {sealArt(badge.artwork ?? badge.type)}
              </span>
            )}
            <div>
              <b>
                {badge.sellerClaim === true
                  ? t('declared-badge', { name: badge.label })
                  : badge.label}
              </b>
              <CertificateNote badge={badge} seller={offer.seller.name} />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * Who stands behind a badge, in words, as a short hierarchy under the type name: one sentence for
 * who issued it and to whom, then one compact line for when it ends and how it was checked. The
 * seller's own declaration is never worded as certified. Dates are calendar dates, so they are
 * formatted in UTC and never shift a day.
 */
function CertificateNote({
  badge,
  seller,
}: {
  readonly badge: CertificationBadge;
  readonly seller: string;
}) {
  const t = useTranslations('product');
  const locale = useLocale();
  if (badge.sellerClaim === true) return <p>{t('certificate-declared', { seller })}</p>;
  const issuer = badge.issuer;
  const manufacturer = badge.basis === 'MANUFACTURER';
  const who =
    issuer === undefined
      ? manufacturer
        ? t('certificate-issued-manufacturer')
        : t('certificate-issued', { seller })
      : manufacturer
        ? t('certificate-issued-manufacturer-by', { issuer })
        : t('certificate-issued-by', { issuer, seller });
  const verified = badge.verifiedWithIssuer === true;
  return (
    <>
      <p>{who}</p>
      <p className="certmeta">
        {badge.validUntil === undefined ? null : (
          <span>
            {t('certificate-valid-until', {
              date: formatDate(badge.validUntil, locale, { dateStyle: 'medium' }),
            })}
          </span>
        )}
        {verified ? (
          <span className="certok">
            <Icon name="check" />
            {t('certificate-verified')}
          </span>
        ) : (
          <span>{t('certificate-reviewed')}</span>
        )}
      </p>
    </>
  );
}
