'use client';

import {
  ListColumnsPanel,
  ListFilterPanel,
  ListSortPanel,
  TextField,
  type ListFilterControl,
  type ListFilterField,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { longDay } from '../dashboard/kpi-format.ts';
import { KPI_PERIODS } from '../dashboard/kpi-types.ts';
import {
  ANY_MAP_STATUS,
  DEFAULT_MAP_PERIOD,
  MAP_FIELDS,
  MAP_SELECTIONS,
  MAP_STATUSES,
  POSTCODE_MAX,
  asksWhoSells,
  isMapReason,
  isMapStatus,
  rangeOf,
  type MapFilterOptions,
} from './seller-map-filters.ts';
import {
  DEFAULT_COLUMNS,
  NO_ACTIVITY,
  OPTIONAL_COLUMNS,
  SORTS,
  cleanColumns,
  defaultDirection,
  filtersFor,
  type Direction,
  type Filters,
  type OptionalColumn,
  type Sort,
} from './seller-list-query.ts';
import { KINDS, TAX_CHECK_FILTERS, isStateTab, type Tab } from './types.ts';

/**
 * The map filters of the applied values; the default period is left out, like any default. A period
 * alone asks who sold in it, and a reason alone who is not selling for it, unless its row only stayed
 * behind when the status was removed.
 */
function mapValues(applied: Readonly<Record<string, string>>, hadStatus: boolean): Filters {
  const values =
    hadStatus || applied['mapStatus'] !== undefined
      ? applied
      : applied['reason'] !== undefined
        ? { ...applied, mapStatus: 'not-selling' }
        : applied['period'] !== undefined
          ? { ...applied, mapStatus: 'selling' }
          : applied;
  return Object.fromEntries(
    MAP_FIELDS.flatMap((field) => {
      const value = values[field]?.trim() ?? '';
      return value === '' || (field === 'period' && value === DEFAULT_MAP_PERIOD)
        ? []
        : [[field, value]];
    }),
  );
}

/** The words of the seller map's filters, for the panel and the chips. */
export function useMapWords() {
  const t = useTranslations('sellers.list.filter');
  const locale = useLocale();
  const period = (value: string): string => {
    const range = rangeOf(value);
    if (range !== null) {
      return t('period.range', {
        from: longDay(range.from, locale),
        to: longDay(range.to, locale),
      });
    }
    const known = KPI_PERIODS.find((preset) => preset === value);
    return known === undefined ? value : t(`period.${known}`);
  };
  return {
    period,
    status: (value: string): string => (isMapStatus(value) ? t(`map-status.${value}`) : value),
    reason: (value: string): string => (isMapReason(value) ? t(`reason.${value}`) : value),
    selection: (value: string): string => {
      const known = MAP_SELECTIONS.find((selection) => selection === value);
      return known === undefined ? value : t(`selection.${known}`);
    },
  };
}

/**
 * The filter builder: the submission kind (awaiting review), the outside-the-area switch
 * (incomplete), the filters of the seller map (all sellers) and the service area and activity
 * (every tab read from the seller files). The identity state tabs have no filter, so the page does
 * not offer this panel there.
 */
export function SellersFilterPanel({
  view,
  filters,
  areas,
  activities,
  map,
  canSeeRates,
  canSeeTaxChecks,
  onApply,
  close,
}: {
  readonly view: Tab;
  readonly filters: Filters;
  readonly areas: readonly { readonly code: string; readonly name: string }[];
  /** The Market's business activities (empty when the admin may not read them). */
  readonly activities: readonly { readonly id: string; readonly name: string }[];
  /** The filters of the seller map this admin may use; null when none. */
  readonly map: MapFilterOptions | null;
  /** The admin may see the commission rates of sellers, so may filter by them. */
  readonly canSeeRates: boolean;
  /** The admin may see the tax details of sellers, so may filter by their open checks. */
  readonly canSeeTaxChecks: boolean;
  readonly onApply: (filters: Filters) => void;
  readonly close: () => void;
}) {
  const t = useTranslations('sellers.list.filter');
  const ts = useTranslations('sales-lists');
  const words = useMapWords();
  const current = filtersFor(view, filters);
  const mapOffered = view === 'all' && map !== null;
  const canAskWhoSells = map?.statuses.includes('selling') === true;
  const fields: ListFilterField[] = [
    ...(view === 'awaiting-review'
      ? [
          {
            id: 'kind',
            label: t('name.kind'),
            options: KINDS.map((value) => ({ value, label: t(`kind.${value}`) })),
          },
        ]
      : []),
    ...(view === 'incomplete'
      ? [
          {
            id: 'outsideArea',
            label: t('name.outsideArea'),
            options: [{ value: 'true', label: t('outside-area-yes') }],
          },
        ]
      : []),
    ...(view === 'all' && canSeeTaxChecks
      ? [
          {
            id: 'taxCheck',
            label: t('name.taxCheck'),
            options: TAX_CHECK_FILTERS.map((value) => ({ value, label: t(`tax-check.${value}`) })),
          },
        ]
      : []),
    ...(mapOffered
      ? [
          {
            id: 'mapStatus',
            label: t('name.mapStatus'),
            options: MAP_STATUSES.filter(
              (value) => value === ANY_MAP_STATUS || map.statuses.includes(value),
            ).map((value) => ({ value, label: words.status(value) })),
          },
          ...(canAskWhoSells
            ? [
                {
                  id: 'period',
                  label: t('name.period'),
                  // A range comes from a link of the map; here it can be kept or changed to a preset.
                  options: [
                    ...KPI_PERIODS,
                    ...(current.period !== undefined && rangeOf(current.period) !== null
                      ? [current.period]
                      : []),
                  ].map((value) => ({ value, label: words.period(value) })),
                },
                {
                  id: 'reason',
                  label: t('name.reason'),
                  options: map.reasons.map((value) => ({ value, label: words.reason(value) })),
                },
              ]
            : []),
          ...(map.regionLabel !== null && map.regions.length > 0
            ? [
                {
                  id: 'region',
                  label: map.regionLabel,
                  options: map.regions.map((region) => ({
                    value: region.code,
                    label: region.name,
                  })),
                },
              ]
            : []),
          ...(map.postcodeLabel !== null
            ? [
                {
                  id: 'postcode',
                  label: map.postcodeLabel,
                  options: [],
                  control: ({ label, value, onChange }: ListFilterControl) => (
                    <TextField
                      label={label}
                      value={value}
                      maxLength={POSTCODE_MAX}
                      autoComplete="off"
                      onChange={(event) => onChange(event.target.value)}
                    />
                  ),
                },
              ]
            : []),
          {
            id: 'selection',
            label: t('name.selection'),
            options: MAP_SELECTIONS.map((value) => ({ value, label: words.selection(value) })),
          },
        ]
      : []),
    ...(areas.length > 1
      ? [
          {
            id: 'areaCode',
            label: t('name.areaCode'),
            options: areas.map((area) => ({ value: area.code, label: area.name })),
          },
        ]
      : []),
    ...(activities.length > 0 && !isStateTab(view)
      ? [
          {
            id: 'activityId',
            label: t('name.activityId'),
            options: [
              { value: NO_ACTIVITY, label: t('activity-none') },
              ...activities.map((activity) => ({ value: activity.id, label: activity.name })),
            ],
          },
        ]
      : []),
    ...(canSeeRates && !isStateTab(view)
      ? [
          {
            id: 'ownRate',
            label: t('name.ownRate'),
            options: [{ value: 'true', label: t('own-rate-yes') }],
          },
        ]
      : []),
  ];
  // A filter whose field was not offered when the panel opened (its options were not read, or the
  // admin may not use it) has no row here, so applying the others must not drop it.
  const [offered] = useState(() => new Set(fields.map((field) => field.id)));
  const hidden = Object.fromEntries(
    Object.entries(current).filter(([field]) => !offered.has(field)),
  ) as Filters;
  const panel = (
    <ListFilterPanel
      fields={fields}
      values={
        // The days Selling looks at when none were chosen, so that they can be seen and changed.
        canAskWhoSells && asksWhoSells(current.mapStatus)
          ? { ...current, period: current.period ?? DEFAULT_MAP_PERIOD }
          : current
      }
      labels={{
        title: t('title'),
        matchAll: ts('filter.match-all'),
        field: ts('filter.field'),
        fieldPlaceholder: ts('filter.field-placeholder'),
        is: ts('filter.is'),
        value: ts('filter.value'),
        valuePlaceholder: ts('filter.value-placeholder'),
        remove: ts('filter.remove'),
        add: ts('filter.add'),
        cancel: ts('filter.cancel'),
        apply: ts('filter.apply'),
      }}
      onApply={(values) =>
        onApply(
          filtersFor(view, {
            ...hidden,
            ...(values['kind'] === undefined || values['kind'] === ''
              ? {}
              : { kind: values['kind'] }),
            ...(values['outsideArea'] === 'true' ? { outsideArea: 'true' } : {}),
            ...(values['taxCheck'] === undefined || values['taxCheck'] === ''
              ? {}
              : { taxCheck: values['taxCheck'] }),
            ...mapValues(values, current.mapStatus !== undefined),
            ...(values['areaCode'] === undefined || values['areaCode'] === ''
              ? {}
              : { areaCode: values['areaCode'] }),
            ...(values['activityId'] === undefined || values['activityId'] === ''
              ? {}
              : { activityId: values['activityId'] }),
            ...(values['ownRate'] === 'true' ? { ownRate: 'true' } : {}),
          }),
        )
      }
      close={close}
    />
  );
  return mapOffered ? (
    <div className="flex flex-col gap-3">
      {panel}
      <p className="text-sm text-fg-muted">{t('map-help')}</p>
    </div>
  ) : (
    panel
  );
}

/** Which words name the two orders of a sort. */
export const sortKindOf = (sort: Sort, view: Tab): 'name' | 'settle' | 'due' | 'newest' =>
  sort === 'name'
    ? 'name'
    : sort === 'tax-due'
      ? 'settle'
      : view === 'awaiting-review'
        ? 'due'
        : 'newest';

/**
 * The sort menu (tabs read from the seller files): the tab's own order, the store name or, with the
 * tax check filter, the day to settle by.
 */
export function SellersSortPanel({
  view,
  sort,
  direction,
  byTaxCheck,
  onChange,
}: {
  readonly view: Tab;
  readonly sort: Sort;
  readonly direction: Direction;
  readonly byTaxCheck: boolean;
  readonly onChange: (sort: Sort, direction: Direction) => void;
}) {
  const t = useTranslations('sellers.list.sort');
  return (
    <ListSortPanel
      name="sellers-sort"
      sort={sort}
      direction={direction}
      fields={SORTS.filter((value) => byTaxCheck || value !== 'tax-due').map((value) => ({
        id: value,
        label: t(`field.${value}`),
      }))}
      defaultDirection={(value) => defaultDirection(value as Sort, view)}
      orderLabels={(value) => {
        const kind = sortKindOf(value as Sort, view);
        return [t(`${kind}.first`), t(`${kind}.second`)];
      }}
      labels={{ by: t('by'), order: t('order') }}
      onChange={(value, next) => onChange(value as Sort, next)}
    />
  );
}

/** The column picker: the store is always shown, the rest can be hidden, shown and moved. */
export function SellersColumnsPanel({
  columns,
  canSeeRates,
  canSeeTaxChecks,
  onSave,
  close,
}: {
  readonly columns: readonly OptionalColumn[];
  readonly canSeeRates: boolean;
  readonly canSeeTaxChecks: boolean;
  readonly onSave: (columns: readonly OptionalColumn[]) => void;
  readonly close: () => void;
}) {
  const t = useTranslations('sellers.list');
  const ts = useTranslations('sales-lists.columns');
  return (
    <ListColumnsPanel
      columns={columns}
      optional={OPTIONAL_COLUMNS.filter(
        (id) =>
          (canSeeRates || id !== 'commission-rate') && (canSeeTaxChecks || id !== 'tax-check'),
      )}
      defaults={DEFAULT_COLUMNS}
      fixed={[{ id: 'store', label: t('col.store') }]}
      optionalLabel={(column) => t(`col.${column as OptionalColumn}`)}
      labels={{
        title: ts('title'),
        help: ts('help'),
        always: ts('always'),
        up: (column) => ts('up', { column }),
        down: (column) => ts('down', { column }),
        reset: ts('reset'),
        save: ts('save'),
      }}
      onSave={(next) => onSave(cleanColumns(next))}
      close={close}
    />
  );
}
