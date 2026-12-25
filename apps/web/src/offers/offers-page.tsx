import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { BrowseCrumb } from '../catalog/browse-crumb.tsx';
import type { ListingSettings } from '../catalog/listing-settings.ts';
import { NO_FILTERS } from '../catalog/listing-state.ts';
import { Crumbs, ProductResults } from '../catalog/results.tsx';
import { Icon } from '../icons/icon.tsx';
import type { OffersPage as OffersData } from '../storefront/offers.ts';
import { isFiltered, offersHref } from './offers-filter.ts';
import { OffersFilters } from './offers-filters.tsx';
import { StoreOfferLines } from './store-offer-lines.tsx';

// The Offers page (`/offers`, marketing plan PR 2.6): the stores' own offers as short lines, then
// every product that costs less right now as the site's card grid, with chips by category and area.
// The grid lists like a category does (storefront lazy load, phase 4): numbered pages, a Load more
// button or automatic loading, by the Market's Product listings setting.

export function OffersPage({
  page,
  settings,
  through,
}: {
  readonly page: OffersData;
  readonly settings: ListingSettings;
  /** The last page the list holds (`?through=N` after Load more); `page` when it did not load more. */
  readonly through: number;
}) {
  const t = useTranslations('offers');
  return (
    <div className="offers">
      <Crumbs trail={[{ label: t('home'), href: '/' }]} current={t('title')} />
      <h1>{t('title')}</h1>
      <Body page={page} settings={settings} through={through} />
    </div>
  );
}

function Body({
  page,
  settings,
  through,
}: {
  readonly page: OffersData;
  readonly settings: ListingSettings;
  readonly through: number;
}) {
  const t = useTranslations('offers');
  const { filter } = page;
  if (page.kind === 'failed')
    return (
      <div className="shop-empty" role="alert">
        <Icon name="info" />
        <h2>{t('failed')}</h2>
        <p>{t('failed-body')}</p>
        {/* A plain link: a full request, so the read really runs again. */}
        <a className="btn ghost" href={offersHref(filter)}>
          {t('try-again')}
        </a>
      </div>
    );
  const { lines } = page;
  const none = isFiltered(filter) ? (
    <div className="shop-empty">
      <Icon name="tag" />
      <h2>{t('no-match')}</h2>
      <p>{t('no-match-body')}</p>
      <Link className="btn" href="/offers">
        {t('all-offers')}
      </Link>
    </div>
  ) : (
    <div className="shop-empty">
      <Icon name="tag" />
      <h2>{t('no-offers')}</h2>
      <p>{t('no-offers-body')}</p>
      <BrowseCrumb className="btn" label={t('browse-products')} />
    </div>
  );
  // The whole shelf fits one page: its size is known, so it is said.
  // The lazy styles say it themselves ("Showing N"), so the line is the numbered style's.
  const whole =
    settings.style === 'numbered' && page.page === 1 && !page.hasMore && page.items.length > 0;
  return (
    <>
      <OffersFilters filter={filter} facets={page.facets} storeName={page.storeName} />
      {/* The lines are the first page's only; later pages go on with the products. */}
      {page.page === 1 && lines.length > 0 ? (
        <StoreOfferLines lines={lines} title={t('lines-title')} />
      ) : null}
      {/* Beside a category there are no lines (they are about a store): the way to them stays. */}
      {page.page === 1 && (lines.length > 0 || filter.category !== undefined) ? (
        <Link className="offers-stores" href="/sellers?offers=1">
          {t('stores-with-offers')}
          <Icon name="chevr" />
        </Link>
      ) : null}
      {page.page === 1 && lines.length > 0 && page.items.length > 0 ? (
        <h2 className="offers-h2">{t('products-title')}</h2>
      ) : null}
      {whole ? <p className="offers-count">{t('on-offer', { count: page.items.length })}</p> : null}
      <ProductResults
        result={{
          items: page.items,
          page: page.page,
          pageSize: page.pageSize,
          hasMore: page.hasMore,
        }}
        hrefFor={(n) => offersHref(filter, n)}
        // Lines without a product that costs less: the lines are the page.
        empty={lines.length > 0 ? null : none}
        gridClass="shop-grid"
        loadMore={{
          scope: { offers: true },
          state: { filters: NO_FILTERS, sort: 'recommended', page: page.page },
          path: offersHref(filter),
          through,
          settings,
        }}
      />
    </>
  );
}

/** The route's loading state: the heading and a grid of grey product cards. */
export function OffersLoading({
  title,
  label,
}: {
  readonly title: string;
  readonly label: string;
}) {
  return (
    <div className="offers" role="status" aria-label={label} aria-busy="true">
      <h1 className="sr-only">{title}</h1>
      <div className="skel title" aria-hidden="true" />
      <div className="shop-grid" aria-hidden="true">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="skel br-skel-card" />
        ))}
      </div>
    </div>
  );
}
