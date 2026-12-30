import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Crumbs } from '../catalog/results.tsx';
import { categoryHref } from '../storefront/links.ts';
import type { Category, ProductDetail, ProductSpecification } from '../storefront/types.ts';
import { FirstReviewInvite } from '../reviews/first-review-invite.tsx';
import { ProductReviews } from '../reviews/product-reviews.tsx';
import type { ProductReviews as ProductReviewsData } from '../reviews/reviews-source.ts';
import { TabBarAutoHide } from '../shell/tabbar-autohide.tsx';
import { Collapsible } from './collapsible.tsx';
import { Description } from './description.tsx';
import type { ProductFoodRead } from './food-facts.ts';
import { FoodSection, type FoodNames } from './food-section.tsx';
import { SellerCards } from './seller-card.tsx';
import {
  SelectedBuyBar,
  SelectedBuyBox,
  SelectedByline,
  SelectedCertificates,
  SelectedGallery,
  SelectedOffer,
  SelectedOtherSellers,
} from './selected-offer.tsx';

// The product page of the approved design (v8): breadcrumb, title, gallery and the buy box (a
// sticky right column from 1000px), then certificates, details, specifications and other sellers. Under 1000px the buy box is in the flow and a sticky buy bar sits above the
// bottom tab bar until the end of the product section. Related products (the `after-details` slot)
// come after other sellers and before the reviews; the ones below the reviews are drawn by the route.

interface SpecGroup {
  readonly code: string | undefined;
  readonly label: string | undefined;
  readonly rows: ProductSpecification[];
}

/**
 * The specification rows in runs of one group. A heading shows only when there are several
 * groups and the group has a word; one group is one plain table, as before.
 */
function specGroups(rows: readonly ProductSpecification[]): SpecGroup[] {
  const groups: SpecGroup[] = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.code === row.group) last.rows.push(row);
    else groups.push({ code: row.group, label: row.groupLabel, rows: [row] });
  }
  return groups.length > 1 ? groups : groups.map((group) => ({ ...group, label: undefined }));
}

export function ProductPage({
  product,
  category,
  trail,
  reviews = null,
  initialVariantId,
  initialSellerId,
  fromStoreLink = true,
  food = { kind: 'hidden' },
  foodNames = { allergens: {}, diets: {} },
  related,
}: {
  readonly product: ProductDetail;
  /** The product's own (deepest) category. */
  readonly category: Pick<Category, 'code' | 'name'> | undefined;
  /** The category path of the breadcrumb, top level first; absent shows `category` alone. */
  readonly trail?: readonly Pick<Category, 'code' | 'name'>[];
  /**
   * The product's reviews while the Market's reviews switch is on for everyone; else null. With a
   * count of zero only the "Be the first to review" invite is drawn, and only for a buyer who may.
   */
  readonly reviews?: ProductReviewsData | null;
  /**
   * The related products row after the details and other sellers, before the reviews (the
   * `after-details` slot), already read; absent draws nothing and holds no place.
   */
  readonly related?: ReactNode;
  /** The Variant the link names (`?v=`), already checked; absent opens the default Variant. */
  readonly initialVariantId?: string | undefined;
  /** The seller the link names (`?s=`), already checked; its offer opens in the buy box. */
  readonly initialSellerId?: string | undefined;
  /** False when the seller came from a product card (`?o=`), not a store page (`?s=`). */
  readonly fromStoreLink?: boolean;
  /** The diet and allergen facts (DA4); `hidden` while the Market's switch is off. */
  readonly food?: ProductFoodRead;
  readonly foodNames?: FoodNames;
}) {
  const t = useTranslations('product');
  const tc = useTranslations('catalog');
  const tr = useTranslations('reviews');
  return (
    <SellerCards>
      <SelectedOffer
        key={`${product.id}:${initialVariantId ?? ''}:${initialSellerId ?? ''}`}
        product={product}
        initialVariantId={initialVariantId}
        initialSellerId={initialSellerId}
        fromStoreLink={fromStoreLink}
        food={food}
        foodNames={foodNames}
      >
        <TabBarAutoHide />
        <Crumbs
          trail={[
            { label: tc('home'), href: '/' },
            { label: tc('browse-products'), browse: true },
            ...(trail ?? (category ? [category] : [])).map((step) => ({
              label: step.name,
              href: categoryHref(step.code),
            })),
          ]}
          current={product.name}
        />
        <div className="pdp">
          <div className="pl1">
            <div className="ptit">
              <h1>
                <bdi>{product.name}</bdi>
              </h1>
              <SelectedByline />
            </div>
            <SelectedGallery />
          </div>
          <aside className="pr1" aria-label={t('buy-options')}>
            <SelectedBuyBox />
          </aside>
          <div className="pl2">
            <SelectedCertificates />
            <FoodSection
              read={food}
              names={foodNames}
              preferencesHref="/account/food-preferences"
            />
            {product.description || product.specifications.length > 0 ? (
              <section className="sec">
                {product.description ? (
                  <Collapsible title={t('details')} level="h2">
                    <Description text={product.description} />
                  </Collapsible>
                ) : null}
                {product.specifications.length > 0 ? (
                  <Collapsible
                    title={t('specifications')}
                    level={product.description ? 'h3' : 'h2'}
                  >
                    {specGroups(product.specifications).map((group, index) => (
                      <div key={group.code ?? index} className="spec-group">
                        {group.label === undefined ? null : product.description ? (
                          <h4 className="spec-title">{group.label}</h4>
                        ) : (
                          <h3 className="spec-title">{group.label}</h3>
                        )}
                        <dl className="spec">
                          {group.rows.map((s) => (
                            <div key={s.code ?? s.label}>
                              <dt>
                                <bdi>{s.label}</bdi>
                              </dt>
                              <dd>
                                <bdi>{s.value}</bdi>
                              </dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    ))}
                  </Collapsible>
                ) : null}
              </section>
            ) : null}
            <SelectedOtherSellers />
          </div>
        </div>
        {related === undefined ? null : (
          <>
            {reviews === null || reviews.summary.count === 0 ? null : (
              <a className="rel-skip" href="#reviews">
                {t('skip-to-reviews')}
              </a>
            )}
            {related}
          </>
        )}
        {reviews === null ? null : reviews.summary.count === 0 ? (
          <FirstReviewInvite productId={product.id} section />
        ) : (
          <>
            <ProductReviews
              productId={product.id}
              summary={reviews.summary}
              initial={reviews.page}
              photoBase={reviews.photoBase}
              sellers={Object.fromEntries(
                (product.variants?.flatMap((v) => v.offers) ?? product.offers).map((o) => [
                  o.seller.id.toLowerCase(),
                  o.seller.name,
                ]),
              )}
            />
            <p className="rv-policy">
              <Link href="/review-policy">{tr('policy')}</Link>
            </p>
          </>
        )}
        <SelectedBuyBar />
      </SelectedOffer>
    </SellerCards>
  );
}

/** The loading state, shaped like the page so nothing jumps when it lands. */
export function ProductLoading({ label }: { readonly label: string }) {
  return (
    <div role="status" aria-label={label} className="loading">
      <div className="skel line" />
      <div className="pdp" aria-hidden="true">
        <div className="pl1">
          <div className="skel title" />
          <div className="skel gphoto" />
        </div>
        <div className="pr1">
          <div className="skel bbox" />
        </div>
      </div>
    </div>
  );
}
