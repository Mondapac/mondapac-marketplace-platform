import { notFound } from 'next/navigation';
import { cache } from 'react';
import { maxThroughOf } from '../../../../src/catalog/listing-settings.ts';
import { loadListingSettings } from '../../../../src/catalog/listing-settings-source.ts';
import { throughOf } from '../../../../src/catalog/listing-state.ts';
import { ClosedStoreView } from '../../../../src/errors/closed-store.tsx';
import { LoadedShowcases } from '../../../../src/home/loaded-showcases.tsx';
import { SellerPage } from '../../../../src/seller/seller-page.tsx';
import { pageMetadata, seoDescription } from '../../../../src/seo/metadata.ts';
import { SELLER_RATINGS_SHOWN } from '../../../../src/storefront/features.ts';
import { loadClosedStore, loadSeller } from '../../../../src/storefront/source.ts';
import { storePageOf } from '../../../../src/storefront/store-products.ts';
import type { SellerShop } from '../../../../src/storefront/types.ts';

interface Props {
  readonly params: Promise<{ slug: string }>;
  /** `page` pages the Products tab of a real store. */
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * One read of the store per request: the head and the page both need it, and its products list is
 * the heaviest read of the page. Plain values as arguments, so both calls share the one answer.
 */
const readShop = cache((slug: string, page: number, pageSize: number, span: number) =>
  loadSeller(slug, page, { pageSize, span }),
);

/** Whether the shop shows at least one product: the sample's list or a real store's page. */
function hasListedProducts(shop: SellerShop): boolean {
  if ((shop.products?.length ?? 0) > 0) return true;
  return shop.storeProducts?.kind === 'ok' && shop.storeProducts.items.length > 0;
}

/**
 * The seller of the path, or a store not taking orders; undefined for an unknown one. It does not
 * throw: a 404 thrown from `generateMetadata` ends in a body built in the browser, so the head
 * returns no tags for an unknown store and the page itself answers `notFound()`.
 */
async function resolve(params: Props['params'], searchParams: Props['searchParams']) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const page = storePageOf(query['page']);
  // The Products tab loads more by the Market's setting; `?through=N` is the last page Load more
  // reached, so back, refresh and a shared link keep the list.
  const settings = await loadListingSettings();
  const through =
    settings.style === 'numbered' ? page : throughOf(query, page, maxThroughOf(settings));
  const shop = await readShop(slug, page, settings.pageSize, through - page + 1);
  if (shop) return { shop, listing: { settings, through } } as const;
  const closed = await loadClosedStore(slug);
  return closed ? ({ closed } as const) : undefined;
}

export async function generateMetadata({ params, searchParams }: Props) {
  const [found, { slug }] = await Promise.all([resolve(params, searchParams), params]);
  if (found === undefined) return {};
  const path = `/s/${encodeURIComponent(slug)}`;
  if (found.shop) {
    const { shop } = found;
    return pageMetadata({
      name: shop.name,
      description: await seoDescription('seller', {
        name: shop.name,
        location: shop.location,
        // Not known yet from the store read: the description ends after the location.
        about: shop.about ?? '',
      }),
      path,
      template: { type: 'seller', values: { seller: shop.name, city: shop.location } },
      // Only a seller with at least one listed product is indexed (SEO plan, decision 5). A failed
      // products read leaves the page out.
      noindex: !hasListedProducts(shop),
      ...(shop.logo === undefined ? {} : { image: shop.logo }),
    });
  }
  // A closed store leaves the search index while it is closed.
  return pageMetadata({
    name: found.closed.name,
    description: await seoDescription('closed-store', { name: found.closed.name }),
    path,
    noindex: true,
  });
}

export default async function SellerRoute({ params, searchParams }: Props) {
  const [found, { slug }] = await Promise.all([resolve(params, searchParams), params]);
  // `?from=checkout` (the checkout summary's seller link) only adds the way back; any other value
  // is ignored.
  const fromCheckout = (await searchParams)['from'] === 'checkout';
  if (found === undefined) notFound();
  if (!found.shop)
    return <ClosedStoreView store={found.closed} ratingsShown={SELLER_RATINGS_SHOWN} />;
  return (
    <SellerPage
      shop={found.shop}
      ratingsShown={SELLER_RATINGS_SHOWN}
      backToCheckout={fromCheckout}
      listing={found.listing}
      belowHeader={<LoadedShowcases page="seller" slot="below-header" sellerSlug={slug} />}
    />
  );
}
