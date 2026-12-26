import { getTranslations } from 'next-intl/server';
import { SEARCH_SORTS, listingStateOf, throughOf } from '../../../src/catalog/listing-state.ts';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { findProductsThrough } from '../../../src/catalog/through.ts';
import { maxThroughOf } from '../../../src/catalog/listing-settings.ts';
import { loadListingSettings } from '../../../src/catalog/listing-settings-source.ts';
import {
  LiveSearchResults,
  ResultsHeading,
  SearchLoading,
  SearchPrompt,
  SearchResults,
} from '../../../src/search/search-page.tsx';
import {
  QUERY_MIN,
  findStores,
  listingFacets,
  listingIsLive,
  queryOf,
  searchCategory,
  searchCategories,
} from '../../../src/storefront/catalog.ts';
import { pageMetadata, seoDescription } from '../../../src/seo/metadata.ts';
import { SELLER_RATINGS_SHOWN, TOP_RATED_SORT_SHOWN } from '../../../src/storefront/features.ts';
import { productHref } from '../../../src/storefront/links.ts';
import { LoadedShowcases } from '../../../src/home/loaded-showcases.tsx';
import { loadStorefrontContent } from '../../../src/storefront/source.ts';
import type { StorefrontContent } from '../../../src/storefront/types.ts';

interface Props {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ searchParams }: Props) {
  const [query, t] = await Promise.all([searchParams, getTranslations('catalog')]);
  const q = queryOf(query.q);
  const asked = Array.from(q).length >= QUERY_MIN;
  // Result pages stay out of search engines; categories are the indexable lists.
  return pageMetadata({
    name: asked ? t('results-for', { q }) : t('search'),
    description: asked
      ? await seoDescription('search-results', { q })
      : await seoDescription('search'),
    path: asked ? `/search?${new URLSearchParams({ q }).toString()}` : '/search',
    noindex: true,
  });
}

export default async function SearchPage({ searchParams }: Props) {
  const [query, content, t] = await Promise.all([
    searchParams,
    loadStorefrontContent(),
    getTranslations('search-results'),
  ]);
  const q = queryOf(query.q);
  if (Array.from(q).length < QUERY_MIN)
    return <SearchPrompt query={q} min={QUERY_MIN} popular={content.popularSearches} />;

  // A new search shows the loading state; a filter or sort change keeps the results in view.
  return (
    <>
      {searchTop}
      <Suspense
        key={q}
        fallback={<SearchLoading heading={<ResultsHeading query={q} />} label={t('loading')} />}
      >
        <Results q={q} query={query} content={content} />
      </Suspense>
    </>
  );
}

/** A search with no products offers the page's no-results showcases (showcases phase 4). */
const noResults = (count: number, productsTab = true) =>
  count === 0 && productsTab ? <LoadedShowcases page="search" slot="no-results" /> : null;

/** The search page's top slot: a banner above the results. */
const searchTop = <LoadedShowcases page="search" slot="top" />;

async function Results({
  q,
  query,
  content,
}: {
  readonly q: string;
  readonly query: Record<string, string | string[] | undefined>;
  readonly content: StorefrontContent;
}) {
  const code = typeof query.category === 'string' ? query.category : undefined;
  const live = listingIsLive();
  const category = await searchCategory(code);
  const asked = listingStateOf(query);
  // Search offers fewer orders than a category; any other falls back to Best match.
  const sorted =
    SEARCH_SORTS.includes(asked.sort) || (asked.sort === 'top-rated' && TOP_RATED_SORT_SHOWN)
      ? asked
      : { ...asked, sort: 'recommended' as const };
  const settings = await loadListingSettings();
  const through =
    settings.style === 'numbered'
      ? sorted.page
      : throughOf(query, sorted.page, maxThroughOf(settings));
  const scope = { q, ...(category ? { category: category.code } : {}) };
  const facets = await listingFacets(scope);
  if (live) {
    // The API gives no counts, filters, sort or store search: the results page is the grid alone.
    const products = await findProductsThrough(
      { ...scope, ...sorted, pageSize: settings.pageSize },
      through,
    );
    // A GTIN of a published variant opens that variant's product page (variants V8).
    const exact = products.exactMatch;
    if (exact !== undefined)
      redirect(`${productHref(exact.productId)}?v=${encodeURIComponent(exact.variantId)}`);
    return (
      <>
        <LiveSearchResults
          query={q}
          {...(category ? { category } : {})}
          categories={content.categories}
          state={sorted}
          through={through}
          settings={settings}
          products={products}
          facets={facets}
          popular={content.popularSearches}
        />
        {noResults(products.items.length)}
      </>
    );
  }
  // A store filter left over from another search would only show as a bare id: drop it.
  const shown = {
    ...sorted,
    filters: {
      ...sorted.filters,
      sellers: sorted.filters.sellers.filter((id) => facets.sellers.some((s) => s.id === id)),
    },
  };
  const [products, counts, stores] = await Promise.all([
    findProductsThrough({ ...scope, ...shown, pageSize: settings.pageSize }, through),
    searchCategories(q),
    findStores(q),
  ]);
  return (
    <>
      <SearchResults
        query={q}
        {...(category ? { category } : {})}
        categories={content.categories}
        counts={counts}
        state={shown}
        through={through}
        products={products}
        pageSize={settings.pageSize}
        settings={settings}
        facets={facets}
        stores={stores}
        tab={query.tab === 'stores' ? 'stores' : 'products'}
        popular={content.popularSearches}
        ratingsShown={SELLER_RATINGS_SHOWN}
      />
      {noResults(products.items.length, query.tab !== 'stores')}
    </>
  );
}
