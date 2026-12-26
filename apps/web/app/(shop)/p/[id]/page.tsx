import { getLocale, getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';
import { Suspense } from 'react';
import { FromTheBlog } from '../../../../src/blog/from-the-blog.tsx';
import { LoadedShowcases } from '../../../../src/home/loaded-showcases.tsx';
import { PageShowcases } from '../../../../src/home/page-showcases.tsx';
import { loadFoodNames, loadProductFood } from '../../../../src/product/food-facts-source.ts';
import { ProductLoading, ProductPage } from '../../../../src/product/product-page.tsx';
import { ProductViewRecorder } from '../../../../src/product/product-view-recorder.tsx';
import { CONSENT_COOKIE, consentOf } from '../../../../src/consent/consent.ts';
import { storefrontApiConfig } from '../../../../src/storefront/config.ts';
import { loadProductReviews } from '../../../../src/reviews/reviews-source.ts';
import { JsonLd } from '../../../../src/seo/json-ld.tsx';
import {
  canonicalOf,
  pageMetadata,
  requestOrigin,
  seoDescription,
} from '../../../../src/seo/metadata.ts';
import { productPageStructuredData } from '../../../../src/seo/structured-data.ts';
import { sellerFromParam, variantFromParam } from '../../../../src/storefront/product-detail.ts';
import { categoryHref, productHref } from '../../../../src/storefront/links.ts';
import { productForMetadata, resolveProduct } from '../../../../src/storefront/product-route.ts';
import type { ProductDetail } from '../../../../src/storefront/types.ts';
import { loadStorefrontContent } from '../../../../src/storefront/source.ts';
import { loadPageShowcases } from '../../../../src/storefront/page-showcases.ts';
import { isSoldOutEverywhere } from '../../../../src/storefront/related-rows.ts';

interface Props {
  /** `[id]` holds `<name>-<id>`: the page is found by the id at its end. */
  readonly params: Promise<{ id: string }>;
  /**
   * `?v=` names a Variant to open on, `?s=` the seller the buyer came from (a store page) and `?o=`
   * the seller of the Offer a product card showed; the canonical link carries none of them.
   */
  readonly searchParams?: Promise<{
    v?: string | string[];
    s?: string | string[];
    o?: string | string[];
  }>;
}

/** `?v=` and the rest of the query, for the redirect that keeps them. */
const queryOf = async (searchParams: Props['searchParams']) => (await searchParams) ?? {};

export async function generateMetadata({ params }: Props) {
  // Never throws: an unknown or removed product is the page's 404, not the head's (see
  // `productForMetadata`). A path that will redirect still gets the current path as canonical.
  const product = await productForMetadata((await params).id);
  if (product === undefined) return {};
  const path = productHref(product.id, product.name);
  const description =
    product.description.trim() === ''
      ? await seoDescription('product', {
          name: product.name,
          seller: product.offers[0].seller.name,
        })
      : product.description;
  return pageMetadata({
    name: product.name,
    description,
    path,
    // The admin's template for product pages; price and stock are never in it.
    template: {
      type: 'product',
      values: {
        product: product.name,
        seller: product.offers[0].seller.name,
        category: product.categoryTrail?.at(-1)?.name ?? '',
        summary: product.description,
      },
    },
    // The link preview (1200 x 630, photo studio 3f), else the first large photo.
    ...((product.previewImage ?? product.photos[0]) === undefined
      ? {}
      : { image: product.previewImage ?? product.photos[0] }),
  });
}

/**
 * How long the page waits for its `after-details` related row (related products design v2,
 * 5.1.2): it is drawn in the page's own render, before the reviews, so it is never streamed in
 * and nothing is held for it. A row that is late or empty is simply not drawn.
 */
const RELATED_BUDGET_MS = 300;

async function withinBudget<T>(read: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  try {
    return await Promise.race([read, late]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A redirect or a 404 leaves from `resolveProduct`, before anything is sent: the route has no
 * `loading.tsx`, which would flush the shell with a 200 first. What comes after that decision is
 * read inside a Suspense boundary instead, so the skeleton shows while the content and reviews
 * load and the status is already settled.
 */
export default async function ProductRoute({ params, searchParams }: Props) {
  const [{ id }, query] = await Promise.all([params, queryOf(searchParams)]);
  const { product, path } = await resolveProduct(id, query);
  const initialVariantId = variantFromParam(product, query.v);
  const storeSellerId = sellerFromParam(product, query.s);
  const initialSellerId = storeSellerId ?? sellerFromParam(product, query.o);
  const t = await getTranslations('product');
  return (
    <Suspense fallback={<ProductLoading label={t('loading')} />}>
      <ProductContent
        product={product}
        path={path}
        initialVariantId={initialVariantId}
        initialSellerId={initialSellerId}
        fromStoreLink={storeSellerId !== undefined}
      />
    </Suspense>
  );
}

async function ProductContent({
  product,
  path,
  initialVariantId,
  initialSellerId,
  fromStoreLink,
}: {
  readonly product: ProductDetail;
  readonly path: string;
  readonly initialVariantId: string | undefined;
  readonly initialSellerId: string | undefined;
  readonly fromStoreLink: boolean;
}) {
  const [content, origin, t, reviews, food, jar] = await Promise.all([
    loadStorefrontContent(),
    requestOrigin(),
    getTranslations('catalog'),
    // Null while the Market's reviews switch is off (or `internal`) and on a fault; a count of zero
    // for a product with none, where the page only invites a buyer who may write the first one.
    loadProductReviews(product.id),
    // `hidden` while the Market's diet and allergen display switch is off (DA4).
    loadProductFood(product),
    cookies(),
  ]);
  // The view is told to the engagement API only once the buyer accepted Personalization.
  const consent = consentOf(jar.get(CONSENT_COOKIE)?.value);
  const recordView = storefrontApiConfig() !== null && consent?.personalization === true;
  // Asked only when the section shows (the switch is on), so a Market without it pays nothing.
  const foodNames = food.kind === 'hidden' ? undefined : await loadFoodNames(await getLocale());
  // The live tree's path of the product's category (top level first); the sample data has none,
  // so its category code names a top-level category of the menu.
  const sampleCategory = content.categories.find((c) => c.code === product.category);
  const trail =
    product.categoryTrail ??
    (sampleCategory ? [{ code: sampleCategory.code, name: sampleCategory.name }] : []);
  const category = trail[trail.length - 1];
  // The related rows read the product's own category; one read answers both slots, so the
  // streamed `below` slot below reuses it. The page waits for it only within its budget.
  const soldOut = isSoldOutEverywhere(product);
  const relatedRead = loadPageShowcases('product', {
    productId: product.id,
    ...(soldOut ? { soldOut } : {}),
    ...(category === undefined ? {} : { categorySlug: category.code }),
  });
  const related = (await withinBudget(relatedRead, RELATED_BUDGET_MS))?.['after-details'] ?? [];
  // The markup is built from the same read as the page, so price and stock always match it.
  const canonical = origin === undefined ? undefined : canonicalOf({ path }, origin);
  const data =
    origin === undefined || canonical === undefined
      ? null
      : productPageStructuredData(
          product,
          // The visible crumbs, without "Browse products" (a panel, not a page).
          [
            { name: t('home'), path: '/' },
            ...trail.map((step) => ({ name: step.name, path: categoryHref(step.code) })),
            { name: product.name },
          ],
          origin,
          canonical,
        );
  return (
    <>
      <JsonLd data={data} />
      <ProductPage
        product={product}
        category={category}
        trail={trail}
        reviews={reviews}
        initialVariantId={initialVariantId}
        initialSellerId={initialSellerId}
        fromStoreLink={fromStoreLink}
        food={food}
        {...(foodNames === undefined ? {} : { foodNames })}
        {...(related.length === 0 ? {} : { related: <PageShowcases views={related} /> })}
      />
      {/* The posts that link this product (blog upgrade PR 4.6); streamed, left out when none. */}
      <FromTheBlog target={{ kind: 'product', id: product.id }} />
      {/* "This page" showcases read the product's own category (showcases phase 4). */}
      <LoadedShowcases
        page="product"
        slot="below"
        productId={product.id}
        {...(soldOut ? { soldOut } : {})}
        {...(category === undefined ? {} : { categorySlug: category.code })}
      />
      {recordView && consent !== null ? (
        <ProductViewRecorder productId={product.id} consent={consent} />
      ) : null}
    </>
  );
}
