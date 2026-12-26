'use client';

import type { MenuItem, SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { kpiMoney } from '../dashboard/kpi-format.ts';
import type { KpiSelection } from '../dashboard/kpi-range.ts';
import type { KpiMoney } from '../dashboard/kpi-types.ts';
import { keepPostcode } from '../sellers/seller-map-filters.ts';
import { useActivityNames } from '../sellers/use-activity-names.ts';
import { numberFormat } from '../shared/intl.ts';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedAnswer,
  PagedFilterField,
  PagedListConfig,
} from '../shared/paged-list/types.ts';
import { useDistance } from './distance.ts';
import { mapHref, sellersHref, type MapPlace } from './place.ts';
import { LINK } from './side-cards.tsx';
import {
  MAP_POSTCODES_EXPORT_PATH,
  MAP_POSTCODES_PATH,
  type Band,
  type Distances,
} from './types.ts';

export type PostcodesTab = 'all' | 'far' | 'sales';
/** What the session may see; the API checks each again. */
export interface PostcodesKeys {
  readonly postcodes: boolean;
  readonly products: boolean;
  readonly money: boolean;
  readonly orders: boolean;
}

interface PostcodeListRow {
  readonly postcode: string;
  readonly council: string | null;
  /** Null with a `band`: nobody anywhere. */
  readonly distance: number | null;
  readonly band: Band | null;
  readonly selling: number | null;
  readonly gmvWithTax: KpiMoney | null;
}
interface PostcodeAnswer extends PagedAnswer<PostcodeListRow> {
  readonly areaName: string;
  readonly councils: readonly { readonly code: string; readonly name: string }[];
}
type Facts = Pick<PostcodeAnswer, 'areaName' | 'councils'>;

/** The words and distances of the Market. */
export interface PostcodesMarket {
  readonly postcodeLabel: string;
  /** Null while the councils are not known: no column and no filter then. */
  readonly councilLabel: string | null;
  readonly coverage: Distances;
}

const SAVED_KEY = 'admin.dashboard.seller-map-postcodes';
const BANDS: readonly Band[] = ['near', 'between', 'far'];
/** What a postcode can start with; the API reads small letters too. */
const TYPED = /^[A-Za-z0-9 -]+$/;

/**
 * Every postcode of a service area, with its nearest seller now and its sales in the period: a super
 * list asked by POST, so that neither the search nor a ticked postcode is ever in a URL. Its file
 * holds postcode, council and distance only.
 */
export function PostcodesList({
  place,
  activityId,
  tab,
  keys,
  market: { postcodeLabel, councilLabel, coverage },
  period,
  csrfToken,
  accountId,
  marketId,
  paging,
}: {
  readonly place: MapPlace;
  readonly activityId: string | null;
  readonly tab: PostcodesTab;
  readonly keys: PostcodesKeys;
  readonly market: PostcodesMarket;
  readonly period: KpiSelection;
  readonly csrfToken: string;
  readonly accountId: string;
  readonly marketId: string;
  readonly paging: ListPagingMode;
}) {
  const t = useTranslations('analytics.seller-map-postcodes');
  const locale = useLocale();
  const distance = useDistance();
  const activities = useActivityNames();
  const [facts, setFacts] = useState<Facts | null>(null);
  const { products, money, orders } = keys;
  const hasCouncils = councilLabel !== null;
  const { unit, near, far } = coverage;

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<PostcodeListRow> => {
      switch (id) {
        case 'postcode':
          return {
            id,
            header: postcodeLabel,
            primary: true,
            cell: (row) => <span className="font-medium tabular-nums text-fg">{row.postcode}</span>,
          };
        case 'council':
          return { id, header: councilLabel ?? header, cell: (row) => row.council ?? '-' };
        case 'distance':
          return {
            id,
            header,
            numeric: true,
            cell: (row) =>
              row.band === null
                ? '-'
                : row.distance === null
                  ? t('nowhere')
                  : distance(row.distance, unit),
          };
        case 'selling':
          return {
            id,
            header,
            numeric: true,
            cell: (row) =>
              row.selling === null ? '-' : numberFormat(locale, {}).format(row.selling),
          };
        default:
          return {
            id,
            header,
            numeric: true,
            cell: (row) => (row.gmvWithTax === null ? '-' : kpiMoney(row.gmvWithTax, locale)),
          };
      }
    },
    [postcodeLabel, councilLabel, unit, distance, locale, t],
  );

  const placeKey = JSON.stringify([place, period]);
  const config = useMemo((): PagedListConfig<PostcodeListRow> => {
    const [{ region, area }, { id: days, ...range }] = JSON.parse(placeKey) as [
      MapPlace,
      { readonly id: string },
    ];
    const optional = [
      ...(hasCouncils ? ['council'] : []),
      ...(products ? ['distance'] : []),
      ...(orders ? ['selling'] : []),
      ...(money ? ['gmv'] : []),
    ];
    const sorts = [
      'postcode' as const,
      ...(hasCouncils ? (['council'] as const) : []),
      ...(products ? (['distance'] as const) : []),
      ...(money ? (['gmv'] as const) : []),
    ];
    return {
      ns: 'analytics.seller-map-postcodes',
      endpoint: MAP_POSTCODES_PATH,
      postBody: { ...(region === null ? {} : { region }), area, period: days, ...range },
      ...(products
        ? {
            exportEndpoint: MAP_POSTCODES_EXPORT_PATH,
            exportName: 'postcode-coverage',
            exportKeepsSort: true,
            exportSelected: true,
          }
        : { readOnly: true }),
      rowId: (row) => row.postcode,
      rowName: (row) => row.postcode,
      tabs: ['all', ...(products ? ['far'] : []), ...(money ? ['sales'] : [])],
      tabParams: (view) => ({ view }),
      search: { max: 10, saved: false, accepts: (text) => TYPED.test(text) },
      sorts: sorts.map((id) => ({
        id,
        orders: [t(`sort.${id}.first`), t(`sort.${id}.second`)] as const,
        defaultDirection: id === 'distance' || id === 'gmv' ? ('desc' as const) : ('asc' as const),
      })),
      defaultSort: 'postcode',
      fixedColumns: ['postcode'],
      optionalColumns: optional,
      defaultColumns: optional,
      columnDefs,
      rowActions: (row): readonly MenuItem[] =>
        row.distance === 0 || (row.selling ?? 0) > 0
          ? [
              {
                id: 'sellers',
                label: t('open-sellers'),
                onSelect: () => {
                  keepPostcode(row.postcode);
                  // A new document, as every way to a list from the map.
                  window.location.assign(
                    sellersHref({ status: 'any' }, { region, area }, null, period),
                  );
                },
              },
            ]
          : [],
      hideEmptyActions: true,
      icon: 'search',
      savedKey: SAVED_KEY,
      savedViews: true,
    };
    // `place` and `period` are named by their key.
  }, [placeKey, hasCouncils, products, orders, money, columnDefs, t]);

  const fields = useMemo((): readonly PagedFilterField[] => {
    const limits = { near: distance(near, unit), far: distance(far, unit) };
    return [
      ...(products && activities.length > 0
        ? [
            {
              id: 'activityId',
              label: t('filter.activity'),
              options: activities.map(({ id, name }) => ({ value: id, label: name })),
            },
          ]
        : []),
      ...(products
        ? [
            {
              id: 'band',
              label: t('filter.band'),
              options: BANDS.map((band) => ({
                value: band,
                label: t(`band.${band}`, limits),
              })),
            },
          ]
        : []),
      ...(councilLabel !== null && facts !== null && facts.councils.length > 0
        ? [
            {
              id: 'council',
              label: councilLabel,
              options: facts.councils.map(({ code, name }) => ({ value: code, label: name })),
            },
          ]
        : []),
    ];
  }, [products, activities, facts, councilLabel, near, far, unit, distance, t]);

  const onAnswer = useCallback((answer: PagedAnswer<PostcodeListRow>) => {
    const { areaName, councils } = answer as PostcodeAnswer;
    setFacts({ areaName, councils });
  }, []);

  const opensAt = tab === 'far' && products ? 'far' : tab === 'sales' && money ? 'sales' : 'all';
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <nav aria-label={t('trail')}>
        <ol className="flex flex-wrap items-center gap-x-2 text-sm">
          <li className="flex items-center gap-2">
            <a className={LINK} href={mapHref(place, activityId, period)}>
              {t('map')}
            </a>
            <span aria-hidden="true" className="text-fg-muted">
              {'\u203a'}
            </span>
          </li>
          <li aria-current="page" className="font-semibold text-fg">
            {facts?.areaName ?? '\u2026'}
          </li>
        </ol>
      </nav>
      <PagedSuperList
        config={config}
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        fields={fields}
        csrfToken={csrfToken}
        initial={{
          tab: opensAt,
          ...(opensAt === 'all'
            ? {}
            : { sort: opensAt === 'far' ? 'distance' : 'gmv', direction: 'desc' as const }),
          ...(activityId === null || !products ? {} : { filters: { activityId } }),
        }}
        onAnswer={onAnswer}
      />
      <p className="text-xs text-fg-muted">{t('note')}</p>
    </div>
  );
}
