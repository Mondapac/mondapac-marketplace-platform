import { useTranslations } from 'next-intl';
import { BrowseCrumb } from '../catalog/browse-crumb.tsx';
import type { ListingSettings } from '../catalog/listing-settings.ts';
import { NO_FILTERS } from '../catalog/listing-state.ts';
import { Crumbs, ProductResults } from '../catalog/results.tsx';
import { Icon } from '../icons/icon.tsx';
import type { OffersPage as OffersData } from '../storefront/offers.ts';

// The Offers page (`/offers`): every product on special right now, newest special first, as the
// site's card grid. It lists like a category does (storefront lazy load, phase 4): numbered pages,
// a Load more button or automatic loading, by the Market's Product listings setting. The route
// gives no total, so the pager offers the previous and the next page only.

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
  if (page.kind === 'failed')
    return (
      <div className="shop-empty" role="alert">
        <Icon name="info" />
        <h2>{t('failed')}</h2>
        <p>{t('failed-body')}</p>
        {/* A plain link: a full request, so the read really runs again. */}
        <a className="btn ghost" href="/offers">
          {t('try-again')}
        </a>
      </div>
    );
  const none = (
    <div className="shop-empty">
      <Icon name="tag" />
      <h2>{t('none')}</h2>
      <p>{t('none-body')}</p>
      <BrowseCrumb className="btn" label={t('browse-products')} />
    </div>
  );
  // The whole shelf fits one page: its size is known, so it is said.
  // The lazy styles say it themselves ("Showing N"), so the line is the numbered style's.
  const whole =
    settings.style === 'numbered' && page.page === 1 && !page.hasMore && page.items.length > 0;
  return (
    <>
      {whole ? <p className="offers-count">{t('count', { count: page.items.length })}</p> : null}
      <ProductResults
        result={{
          items: page.items,
          page: page.page,
          pageSize: page.pageSize,
          hasMore: page.hasMore,
        }}
        hrefFor={(n) => (n === 1 ? '/offers' : `/offers?page=${n}`)}
        empty={none}
        gridClass="shop-grid"
        loadMore={{
          scope: { offers: true },
          state: { filters: NO_FILTERS, sort: 'recommended', page: page.page },
          path: '/offers',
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
