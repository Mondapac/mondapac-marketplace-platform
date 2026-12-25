import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { BrowseCrumb } from '../catalog/browse-crumb.tsx';
import { Icon } from '../icons/icon.tsx';
import type { SellerResults } from '../storefront/types.ts';
import {
  FollowingSignIn,
  SellerSortSelect,
  SellersFilters,
  SellersSearch,
  SellersSessionSync,
  minimumLabel,
} from './sellers-controls.tsx';
import {
  sellersHref,
  sellersNarrowed,
  withDistance,
  withSellerFlag,
  withSellerSearch,
  withSellerValue,
  withSellersPage,
  withoutOpenNow,
  withoutSellerNarrowing,
  type SellerGroup,
  type SellersState,
} from './sellers-state.ts';
import { FocusNewStores } from './focus-new.tsx';
import { StoreCard, StoreCardSkeleton } from './store-card.tsx';

// The sellers page (approved design sellers-a-teal v4). There is no visible title: the page opens
// with "All stores", its filters (the product listing's pattern), the count and sort, and the
// store grid, 12 at a time with "Show more". There is no "Closest to you" section (john removed
// it); distance shows only as a filter and a sort, when the buyer's location is in the area.

export const SELLERS_PATH = '/sellers';
export const SELLERS_PAGE_SIZE = 12;

export function SellersPage({
  results,
  state: asked,
  ratingsShown,
}: {
  readonly results: SellerResults;
  readonly state: SellersState;
  readonly ratingsShown: boolean;
}) {
  const t = useTranslations('sellers');
  const path = SELLERS_PATH;
  const { items, total, facets, location } = results;
  // "Open now" left in an old URL while it is not on offer: the list was read without it.
  const state = facets.openNow === undefined ? withoutOpenNow(asked) : asked;

  if (results.all === 0)
    return (
      <div className="sl">
        <h1 className="sr-only">{t('title')}</h1>
        <div className="sl-empty">
          <Icon name="store" />
          <h2>{t('none-title')}</h2>
          <p>{t('none-body')}</p>
          <BrowseCrumb className="btn" label={t('browse-products')} />
        </div>
      </div>
    );

  const rest = total - items.length;
  return (
    <div className="sl">
      <h1 className="sr-only">{t('title')}</h1>
      <section aria-labelledby="sl-all">
        <SellersSessionSync personal={results.personal === true} />
        <div className="sl-head">
          <h2 id="sl-all">{t('all-stores')}</h2>
          {results.filtersOffered === false ? null : <SellersSearch path={path} state={state} />}
        </div>
        {results.filtersOffered === false ? null : (
          <SellersFilters
            path={path}
            state={state}
            facets={facets}
            total={total}
            offered={results.sorts}
          />
        )}
        {/* Without filters on offer, the empty state below is the one way out of an old URL. */}
        {results.filtersOffered === false ? null : (
          <ActiveSellerFilters results={results} state={state} />
        )}
        <div className="rbar">
          <p className="cnt num" aria-live="polite">
            {t('count', { count: total })}
          </p>
          <SellerSortSelect
            path={path}
            state={state}
            nearest={location === 'inside'}
            offered={results.sorts}
          />
        </div>
        {total === 0 ? (
          <NoStores results={results} state={state} />
        ) : (
          <>
            <div className="sl-grid">
              {items.map((store) => (
                <StoreCard
                  key={store.id}
                  store={store}
                  location={location}
                  ratingsShown={ratingsShown}
                />
              ))}
            </div>
            <FocusNewStores first={(state.page - 1) * SELLERS_PAGE_SIZE} />
            {rest > 0 ? (
              <Link
                className="btn ghost sl-more"
                href={sellersHref(path, withSellersPage(state, state.page + 1))}
                scroll={false}
              >
                {t('show-more', { count: rest })}
              </Link>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}

/** Why no store is listed, and the way on: sign in, or the whole list again. */
function NoStores({
  results,
  state,
}: {
  readonly results: SellerResults;
  readonly state: SellersState;
}) {
  const t = useTranslations('sellers');
  const tc = useTranslations('catalog');
  const everything = sellersHref(SELLERS_PATH, withoutSellerNarrowing(state));
  if (results.signInToFollow === true)
    return (
      <div className="empty rich">
        <h3>{t('following-sign-in')}</h3>
        <p className="hint">{t('following-sign-in-hint')}</p>
        <div className="actions">
          <FollowingSignIn />
          <Link className="btn ghost" href={everything} scroll={false}>
            {t('show-all')}
          </Link>
        </div>
      </div>
    );
  const [title, hint, action] =
    results.filtersOffered === false
      ? [t('filters-unavailable'), t('filters-unavailable-hint'), tc('clear-filters')]
      : state.search !== undefined
        ? [t('search-empty', { text: state.search }), t('search-empty-hint'), t('show-all')]
        : state.filters.following
          ? [t('following-empty'), t('following-empty-hint'), t('show-all')]
          : [t('filters-empty'), t('filters-empty-hint'), tc('clear-filters')];
  return (
    <div className="empty rich">
      <h3>{title}</h3>
      <p className="hint">{hint}</p>
      <Link className="btn" href={everything} scroll={false}>
        {action}
      </Link>
    </div>
  );
}

/** The removable chips of the filters in use, and "Clear all". */
function ActiveSellerFilters({
  results,
  state,
}: {
  readonly results: SellerResults;
  readonly state: SellersState;
}) {
  const t = useTranslations('sellers');
  const tc = useTranslations('catalog');
  const locale = useLocale();
  const { facets } = results;
  const { filters } = state;
  const path = SELLERS_PATH;
  const chips: { key: string; label: string; href: string }[] = [];
  if (state.search !== undefined)
    chips.push({
      key: 'q',
      label: t('search-chip', { text: state.search }),
      href: sellersHref(path, withSellerSearch(state, undefined)),
    });
  if (filters.following)
    chips.push({
      key: 'following',
      label: t('following'),
      href: sellersHref(path, withSellerFlag(state, 'following', false)),
    });
  if (filters.distance !== undefined)
    chips.push({
      key: 'km',
      label: t('within', { km: filters.distance }),
      href: sellersHref(path, withDistance(state, undefined)),
    });
  const group = (key: SellerGroup, label: (id: string) => string) => {
    for (const id of filters[key])
      chips.push({
        key: `${key}:${id}`,
        label: label(id),
        href: sellersHref(path, withSellerValue(state, key, id, false)),
      });
  };
  group('certifications', (id) => facets.certifications.find((c) => c.id === id)?.name ?? id);
  if (filters.sameDay)
    chips.push({
      key: 'sameDay',
      label: tc('same-day'),
      href: sellersHref(path, withSellerFlag(state, 'sameDay', false)),
    });
  if (filters.newSellers)
    chips.push({
      key: 'newSellers',
      label: t('new-sellers'),
      href: sellersHref(path, withSellerFlag(state, 'newSellers', false)),
    });
  if (filters.openNow)
    chips.push({
      key: 'openNow',
      label: t('open-now'),
      href: sellersHref(path, withSellerFlag(state, 'openNow', false)),
    });
  if (filters.offers)
    chips.push({
      key: 'offers',
      label: t('has-offers'),
      href: sellersHref(path, withSellerFlag(state, 'offers', false)),
    });
  group('delivery', (id) => t(`delivery-${id}`));
  if (filters.freeDelivery)
    chips.push({
      key: 'freeDelivery',
      label: t('free-delivery'),
      href: sellersHref(path, withSellerFlag(state, 'freeDelivery', false)),
    });
  if (filters.topRated)
    chips.push({
      key: 'topRated',
      label: t('top-rated'),
      href: sellersHref(path, withSellerFlag(state, 'topRated', false)),
    });
  group('categories', (id) => facets.categories.find((c) => c.id === id)?.name ?? id);
  group('minimums', (id) => {
    const bucket = facets.minimums.find((m) => m.id === id)?.bucket;
    return bucket ? minimumLabel(bucket, t, locale) : id;
  });

  return (
    <div className="act" aria-label={tc('active-filters')} role="group">
      {chips.map((chip) => (
        <Link
          key={chip.key}
          href={chip.href}
          scroll={false}
          aria-label={tc('remove-filter', { name: chip.label })}
        >
          {chip.label}
          <Icon name="close" />
        </Link>
      ))}
      {sellersNarrowed(state) ? (
        <Link
          className="clr"
          href={sellersHref(path, withoutSellerNarrowing(state))}
          scroll={false}
        >
          {tc('clear-all')}
        </Link>
      ) : null}
    </div>
  );
}

/** The route's loading state: the heading row and six grey store cards. */
export function SellersLoading({
  title,
  label,
}: {
  readonly title: string;
  readonly label: string;
}) {
  return (
    <div className="sl" role="status" aria-label={label} aria-busy="true">
      <h1 className="sr-only">{title}</h1>
      <div className="skel title" aria-hidden="true" />
      <div className="sl-grid">
        {Array.from({ length: 6 }, (_, i) => (
          <StoreCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
