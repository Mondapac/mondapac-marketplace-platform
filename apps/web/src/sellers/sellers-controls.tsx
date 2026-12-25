'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useOptimistic, useRef, useState, useTransition } from 'react';
import {
  FilterGroupView,
  FilterOption,
  FilterSwitch,
  FiltersDrawerFrame,
} from '../catalog/filters-drawer.tsx';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import type { MinimumBucket, SellerFacets } from '../storefront/types.ts';
import {
  SEARCH_LENGTH,
  SELLER_SORTS,
  searchTextOf,
  sellerFilterCount,
  sellersHref,
  withDistance,
  withSellerFlag,
  withSellerSearch,
  withSellerSort,
  withSellerValue,
  withoutSellerFilters,
  type Distance,
  type SellerFlag,
  type SellerGroup,
  type SellerSort,
  type SellersState,
} from './sellers-state.ts';

// The sellers page's quick filters, All filters drawer and sort, the same pattern as the product
// listing page. Distance and Nearest first exist only when the buyer's location is inside the
// delivery area (the facets then carry distances).

interface Props {
  readonly path: string;
  readonly state: SellersState;
  readonly facets: SellerFacets;
  /** Matching stores under the current filters. */
  readonly total: number;
  /** The sorts the read can order by; every sort when absent. */
  readonly offered?: readonly SellerSort[] | undefined;
}

/** Loads the page for a new filter or sort state, keeping the scroll position. */
function useApply(path: string, state: SellersState) {
  const router = useRouter();
  const [optimistic, setOptimistic] = useOptimistic(state);
  const [pending, startTransition] = useTransition();
  const apply = (next: SellersState) =>
    startTransition(() => {
      setOptimistic(next);
      router.replace(sellersHref(path, next), { scroll: false });
    });
  return { current: optimistic, pending, apply };
}

/** "No minimum order" or "Up to A$30". */
export function minimumLabel(
  bucket: MinimumBucket,
  t: ReturnType<typeof useTranslations<'sellers'>>,
  locale: string,
): string {
  return bucket.max
    ? t('up-to', { amount: formatMoney(bucket.max, locale, { whole: true }) })
    : t('no-minimum');
}

type ChipIcon = 'check' | 'clock' | 'bolt' | 'store' | 'bag' | 'heart';

/** How long after the last key the list follows what was typed. */
const SEARCH_WAIT_MS = 350;

/**
 * "Search stores": finds a store by its name, together with the filters in use. The list follows
 * the typing after a short wait (from the second character), at once on Enter.
 */
export function SellersSearch({
  path,
  state,
}: {
  readonly path: string;
  readonly state: SellersState;
}) {
  const t = useTranslations('sellers');
  const { apply } = useApply(path, state);
  const applied = state.search ?? '';
  const [text, setText] = useState(applied);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The text the box last asked for: another value in the URL came from elsewhere (a removed chip,
  // Back), so the box takes it over; its own answer never overwrites what is typed meanwhile.
  const asked = useRef(applied);
  // A filter changed during the wait is kept: the search is added to the state of that moment.
  const latest = useRef(state);
  latest.current = state;

  useEffect(() => {
    if (applied === asked.current) return;
    clearTimeout(timer.current);
    asked.current = applied;
    setText(applied);
  }, [applied]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const run = (typed: string) => {
    clearTimeout(timer.current);
    const next = searchTextOf(typed);
    if ((next ?? '') === asked.current) return;
    asked.current = next ?? '';
    apply(withSellerSearch(latest.current, next));
  };

  return (
    <form
      className="shop-search sl-search"
      role="search"
      aria-label={t('search')}
      action={path}
      onSubmit={(event) => {
        event.preventDefault();
        run(text);
      }}
    >
      <Icon name="search" />
      <input
        type="search"
        name="q"
        ref={input}
        aria-label={t('search')}
        placeholder={t('search')}
        autoComplete="off"
        enterKeyHint="search"
        maxLength={SEARCH_LENGTH.max}
        dir="auto"
        value={text}
        onChange={(event) => {
          const typed = event.target.value;
          setText(typed);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => run(typed), SEARCH_WAIT_MS);
        }}
      />
      {text === '' ? null : (
        <button
          type="button"
          aria-label={t('clear-search')}
          onClick={() => {
            setText('');
            run('');
            input.current?.focus();
          }}
        >
          <Icon name="close" />
        </button>
      )}
    </form>
  );
}

/** Sign-in for a visitor who opened a "Stores I follow" link. */
export function FollowingSignIn() {
  const t = useTranslations('sellers');
  const { setLoginOpen } = useStore();
  return (
    <button className="btn" type="button" onClick={() => setLoginOpen(true, { for: 'sellers' })}>
      {t('sign-in')}
    </button>
  );
}

/**
 * Reads the page again when the buyer signs in or out here: signing in brings "Stores I follow",
 * signing out takes the buyer's own list off the screen. Once per change, so a server that cannot
 * tell the buyer yet is not asked in a loop.
 */
export function SellersSessionSync({ personal }: { readonly personal: boolean }) {
  const router = useRouter();
  const { live, sessionReady, customer } = useStore();
  const signedIn = customer !== null;
  const asked = useRef<boolean | null>(null);
  useEffect(() => {
    if (!live || !sessionReady) return;
    if (signedIn === personal) {
      asked.current = null;
      return;
    }
    if (asked.current === signedIn) return;
    asked.current = signedIn;
    router.refresh();
  }, [live, sessionReady, signedIn, personal, router]);
  return null;
}

/** The count of followed stores to offer; none for a visitor, also right after signing out here. */
function useFollowing(facets: SellerFacets): number | undefined {
  const { live, sessionReady, customer } = useStore();
  return live && sessionReady && customer === null ? undefined : facets.following;
}

export function SellersFilters({ path, state, facets, total, offered }: Props) {
  const t = useTranslations('catalog');
  const ts = useTranslations('sellers');
  const { filtersOpen, setFiltersOpen } = useStore();
  const { current, apply } = useApply(path, state);
  const count = sellerFilterCount(current.filters);
  const types = [...facets.categories].sort((a, b) => b.count - a.count).slice(0, 3);
  const topCertificate = [...facets.certifications].sort((a, b) => b.count - a.count)[0];
  const methodCount = (id: string) => facets.delivery?.find((d) => d.id === id)?.count;
  const pickups = methodCount('pickup');
  const following = useFollowing(facets);
  const sameDays = facets.delivery === undefined ? facets.sameDay : methodCount('same-day');
  const chip = (on: boolean, next: SellersState, icon: ChipIcon, label: string, n?: number) => (
    <button
      key={label}
      className="chip"
      type="button"
      aria-pressed={on}
      disabled={n === 0 && !on}
      onClick={() => apply(next)}
    >
      <Icon name={icon} />
      {label}
    </button>
  );

  return (
    <>
      <div className="tools" role="group" aria-label={t('quick-filters')}>
        <span className="lbl">{t('filter-by')}</span>
        {types.map((c) => {
          const on = current.filters.categories.includes(c.id);
          return chip(
            on,
            withSellerValue(current, 'categories', c.id, !on),
            'store',
            c.name,
            c.count,
          );
        })}
        {topCertificate === undefined
          ? null
          : chip(
              current.filters.certifications.includes(topCertificate.id),
              withSellerValue(
                current,
                'certifications',
                topCertificate.id,
                !current.filters.certifications.includes(topCertificate.id),
              ),
              'check',
              topCertificate.name,
              topCertificate.count,
            )}
        {facets.openNow === undefined
          ? null
          : chip(
              current.filters.openNow,
              withSellerFlag(current, 'openNow', !current.filters.openNow),
              'clock',
              ts('open-now'),
              facets.openNow,
            )}
        {pickups === undefined
          ? null
          : chip(
              current.filters.delivery.includes('pickup'),
              withSellerValue(
                current,
                'delivery',
                'pickup',
                !current.filters.delivery.includes('pickup'),
              ),
              'bag',
              ts('delivery-pickup'),
              pickups,
            )}
        {chip(
          current.filters.sameDay,
          withSellerFlag(current, 'sameDay', !current.filters.sameDay),
          'bolt',
          t('same-day'),
          sameDays,
        )}
        {following === undefined
          ? null
          : chip(
              current.filters.following,
              withSellerFlag(current, 'following', !current.filters.following),
              'heart',
              ts('following'),
              following,
            )}
        <button
          className="chip all"
          type="button"
          aria-haspopup="dialog"
          aria-controls="filters-panel"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen(true)}
        >
          <Icon name="menu" />
          {t('all-filters')}
          {count > 0 ? (
            <span className="n num">
              <span aria-hidden="true">{count}</span>
              <span className="sr-only">{t('filters-on', { count })}</span>
            </span>
          ) : null}
        </button>
      </div>
      <SellersDrawer path={path} state={state} facets={facets} total={total} offered={offered} />
    </>
  );
}

function SellersDrawer({ path, state, facets, total, offered }: Props) {
  const t = useTranslations('sellers');
  const tc = useTranslations('catalog');
  const locale = useLocale();
  const { setFiltersOpen } = useStore();
  const { current, pending, apply } = useApply(path, state);
  const following = useFollowing(facets);
  const deliveryCount = (method: string) =>
    facets.delivery?.find((d) => d.id === method)?.count ?? 0;
  const sorts = SELLER_SORTS.filter(
    (s) =>
      (offered === undefined || offered.includes(s)) &&
      (s !== 'nearest' || facets.distances.length > 0),
  );
  const chosenSort = sorts.includes(current.sort) ? current.sort : sorts[0];

  const flag = (key: SellerFlag, label: string, count: number) => (
    <FilterOption
      key={key}
      label={label}
      count={count}
      showZero
      on={current.filters[key]}
      onChange={() => apply(withSellerFlag(current, key, !current.filters[key]))}
    />
  );
  const value = (group: SellerGroup, id: string, label: string, count: number) => {
    const on = current.filters[group].includes(id);
    return (
      <FilterOption
        key={`${group}:${id}`}
        label={label}
        count={count}
        showZero
        on={on}
        onChange={() => apply(withSellerValue(current, group, id, !on))}
      />
    );
  };
  // One radius at a time: ticking another replaces it, unticking the one in use clears it.
  const distance = (km: Distance, count: number) => {
    const on = current.filters.distance === km;
    return (
      <FilterOption
        key={`km:${km}`}
        label={t('within', { km })}
        count={count}
        on={on}
        onChange={() => apply(withDistance(current, on ? undefined : km))}
      />
    );
  };

  return (
    <FiltersDrawerFrame
      pending={pending}
      footer={
        <>
          <button
            className="btn ghost"
            type="button"
            onClick={() => apply(withoutSellerFilters(current))}
            disabled={sellerFilterCount(current.filters) === 0}
          >
            {tc('clear-all')}
          </button>
          <button
            className="btn"
            type="button"
            onClick={() => setFiltersOpen(false)}
            disabled={pending}
          >
            {t('show-stores', { count: total })}
          </button>
        </>
      }
    >
      {following === undefined ? null : (
        <FilterGroupView title={t('group-following')} open>
          <FilterSwitch
            label={t('following')}
            count={following}
            on={current.filters.following}
            onChange={() => apply(withSellerFlag(current, 'following', !current.filters.following))}
          />
        </FilterGroupView>
      )}
      {facets.distances.length > 0 ? (
        <FilterGroupView title={t('group-distance')} open>
          {facets.distances.map((d) => distance(d.km as Distance, d.count))}
        </FilterGroupView>
      ) : null}
      <FilterGroupView title={t('group-type')} open>
        {facets.categories.map((c) => value('categories', c.id, c.name, c.count))}
      </FilterGroupView>
      <FilterGroupView title={t('group-labels')} open>
        {facets.certifications.map((c) =>
          value('certifications', c.id, t('certificate-checked', { name: c.name }), c.count),
        )}
        {facets.openNow === undefined ? null : flag('openNow', t('open-now'), facets.openNow)}
        {facets.offers === undefined ? null : flag('offers', t('has-offers'), facets.offers)}
        {flag('newSellers', t('new-sellers'), facets.newSellers)}
      </FilterGroupView>
      <FilterGroupView title={tc('group-delivery')} open>
        {facets.delivery === undefined ? (
          flag('sameDay', tc('same-day-delivery'), facets.sameDay)
        ) : (
          <>
            {value('delivery', 'pickup', t('delivery-pickup'), deliveryCount('pickup'))}
            {flag('sameDay', t('delivery-same-day'), deliveryCount('same-day'))}
            {value('delivery', 'scheduled', t('delivery-scheduled'), deliveryCount('scheduled'))}
            {value('delivery', 'instant', t('delivery-instant'), deliveryCount('instant'))}
          </>
        )}
        {facets.freeDelivery === undefined
          ? null
          : flag('freeDelivery', t('free-delivery'), facets.freeDelivery)}
      </FilterGroupView>
      {facets.topRated === undefined ? null : (
        <FilterGroupView title={t('group-rating')}>
          {flag('topRated', t('top-rated'), facets.topRated)}
        </FilterGroupView>
      )}
      <FilterGroupView title={t('group-minimum')}>
        {facets.minimums.map((m) =>
          value('minimums', m.id, minimumLabel(m.bucket, t, locale), m.count),
        )}
      </FilterGroupView>
      {/* The sort control sits in the results bar on a wide screen and here on a phone. */}
      <details className="fg sort-g" open>
        <summary>
          <span dir="auto">{t('group-sort')}</span>
          <Icon name="chevd" />
        </summary>
        <div className="opts" role="radiogroup" aria-label={t('group-sort')}>
          {sorts.map((sort) => (
            <label key={sort} className="opt">
              <input
                type="radio"
                name="seller-sort"
                checked={chosenSort === sort}
                onChange={() => apply(withSellerSort(current, sort))}
              />
              <span dir="auto">{t(`sort-${sort}`)}</span>
            </label>
          ))}
        </div>
      </details>
    </FiltersDrawerFrame>
  );
}

/** "Sort by"; Nearest first only when the buyer's location is inside the delivery area. */
export function SellerSortSelect({
  path,
  state,
  nearest,
  offered = SELLER_SORTS,
}: {
  readonly path: string;
  readonly state: SellersState;
  readonly nearest: boolean;
  /** The sorts the read can order by. */
  readonly offered?: readonly SellerSort[] | undefined;
}) {
  const t = useTranslations('sellers');
  const tc = useTranslations('catalog');
  const { current, apply } = useApply(path, state);
  const sorts = SELLER_SORTS.filter((s) => offered.includes(s) && (s !== 'nearest' || nearest));
  return (
    <label className="sortw">
      {tc('sort-by')}
      <span className="sel">
        <select
          value={sorts.includes(current.sort) ? current.sort : sorts[0]}
          onChange={(event) => apply(withSellerSort(current, event.target.value as SellerSort))}
        >
          {sorts.map((sort) => (
            <option key={sort} value={sort}>
              {t(`sort-${sort}`)}
            </option>
          ))}
        </select>
        <Icon name="chevd" />
      </span>
    </label>
  );
}
