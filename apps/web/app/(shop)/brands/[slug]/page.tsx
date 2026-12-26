import { getTranslations } from 'next-intl/server';
import { notFound, permanentRedirect, redirect } from 'next/navigation';
import { FromTheBlog } from '../../../../src/blog/from-the-blog.tsx';
import { BrandPage } from '../../../../src/brands/brand-page.tsx';
import { maxThroughOf } from '../../../../src/catalog/listing-settings.ts';
import { loadListingSettings } from '../../../../src/catalog/listing-settings-source.ts';
import { throughOf } from '../../../../src/catalog/listing-state.ts';
import { JsonLd } from '../../../../src/seo/json-ld.tsx';
import {
  canonicalOf,
  pageMetadata,
  requestOrigin,
  seoDescription,
} from '../../../../src/seo/metadata.ts';
import { brandPageStructuredData } from '../../../../src/seo/structured-data.ts';
import { brandLocation } from '../../../../src/storefront/brand-redirect.ts';
import { brandAllOf, brandPageNumber } from '../../../../src/storefront/brands.ts';
import { queryString } from '../../../../src/storefront/product-route.ts';
import { loadBrand } from '../../../../src/storefront/source.ts';

interface Props {
  readonly params: Promise<{ slug: string }>;
  /** `all=1` opens the full list; `page` pages it. */
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const brandPath = (slug: string) => `/brands/${encodeURIComponent(slug)}`;

/**
 * The brand of the path; an unknown, draft or archived one is a 404. A merged one goes on to the
 * brand that took it: the proxy answers that first with the real 307 or 308
 * (src/storefront/brand-redirect.ts); this is what is left when its read timed out.
 */
async function resolve({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const all = brandAllOf(query['all']);
  const number = all ? brandPageNumber(query['page']) : 1;
  // The full list loads more by the Market's setting; `?through=N` is the last page Load more
  // reached, so back, refresh and a shared link keep the list.
  const settings = await loadListingSettings();
  const through =
    !all || settings.style === 'numbered'
      ? number
      : throughOf(query, number, maxThroughOf(settings));
  const page = await loadBrand(slug, number, all, {
    pageSize: settings.pageSize,
    span: through - number + 1,
  });
  if (!page) notFound();
  if ('movedTo' in page) {
    const to = brandLocation(page.movedTo, queryString(query));
    if (page.permanent) permanentRedirect(to);
    redirect(to);
  }
  return { page, slug, listing: { settings, through } } as const;
}

export async function generateMetadata(props: Props) {
  const { page, slug } = await resolve(props);
  const { brand, all } = page;
  return pageMetadata({
    // The admin's search texts win over the automatic ones, as on a category page.
    name: brand.seo?.title ?? brand.name,
    description:
      brand.seo?.description ??
      (await seoDescription('brand', { name: brand.name, about: brand.summary ?? '' })),
    // The full list and its pages are copies of the brand page: they point at it and stay out of
    // the index, as does a brand with nothing live to show or that the admin hides from search.
    path: brandPath(slug),
    noindex: all || brand.productCount === 0 || brand.seo?.noindex === true,
    ...(brand.logo === undefined ? {} : { image: brand.logo.src }),
  });
}

export default async function BrandRoute(props: Props) {
  const [{ page, slug, listing }, origin, t, tb] = await Promise.all([
    resolve(props),
    requestOrigin(),
    getTranslations('catalog'),
    getTranslations('brands'),
  ]);
  const canonical =
    origin === undefined ? undefined : canonicalOf({ path: brandPath(slug) }, origin);
  const data =
    origin === undefined || canonical === undefined || page.all || page.brand.seo?.noindex === true
      ? null
      : brandPageStructuredData(
          page.brand,
          // The visible crumbs: Home, Brands, the brand.
          [
            { name: t('home'), path: '/' },
            { name: tb('title'), path: '/brands' },
            { name: page.brand.name },
          ],
          origin,
          canonical,
        );
  return (
    <>
      <JsonLd data={data} />
      <BrandPage page={page} listing={listing} />
      {/* The posts that link this brand (blog upgrade PR 4.6), on the brand page itself only: the
          full list is a copy of it. Streamed, left out when none. */}
      {page.all ? null : <FromTheBlog target={{ kind: 'brand', slug }} />}
    </>
  );
}
