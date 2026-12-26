'use client';

import { Badge, type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { callApi } from '../api/client.ts';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import { useDateFilter } from '../shared/paged-list/use-date-filter.ts';
import type {
  ListPagingMode,
  PagedAnswer,
  PagedFilterField,
  PagedListConfig,
} from '../shared/paged-list/types.ts';
import type { RetireAction } from './activity-retire-dialog.tsx';
import {
  API_ACTIVITIES,
  API_CATEGORIES,
  activityPath,
  CATEGORY_MAX_DEPTH,
  type ActivityListExtras,
  type ActivityPage,
  type ActivityRow,
  type ActivityStatus,
  type CategoryTree,
  type Locales,
} from './types.ts';
import { dateFormat, listText, numberFormat } from '../shared/intl.ts';
import { localizedEntry } from '../shared/localized.ts';

/**
 * A row with the counts the list adds and what the API names the caller may do on it: `edit`,
 * `deactivate`, `activate`, `delete`.
 */
export type ActivityListRow = ActivityRow &
  ActivityListExtras & { readonly actions: readonly string[] };
export type ActivityDialog = {
  readonly kind: 'retire';
  readonly action: RetireAction;
  readonly rows: readonly ActivityListRow[];
};

/** How many category names a row shows before "and N more". */
const CATEGORY_NAMES_SHOWN = 3;
/** The Sellers list filtered to one activity (its `activity` query key). */
export const sellersOf = (activityId: string): string =>
  `/sellers?activity=${encodeURIComponent(activityId)}`;

const STATUS_TONE: Record<ActivityStatus, 'success' | 'neutral'> = {
  active: 'success',
  inactive: 'neutral',
};

/**
 * The business activities as a super list (super list phase 2, list 9): Active and Inactive as
 * views, search by name or code, sort, column picker, selection, page numbers or Previous and next
 * and the row Actions menu (Edit…, View sellers, Activate, Deactivate…, Delete…) as the API names
 * them for the row. Columns show the category names, the sellers (a link to the Sellers list
 * filtered to the activity) and the published products. Ticked rows can be activated, deactivated or
 * deleted in bulk. The page owns the dialogs they open.
 */
export function ActivitiesList({
  canEdit,
  paging,
  accountId,
  marketId,
  zone,
  csrfToken,
  onOpen,
  onLocales,
  refreshKey,
  headerAction,
  dialogs,
}: {
  /** Holds `catalog.business-activity.edit`: the bulk actions are offered. */
  readonly canEdit: boolean;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** For saving, renaming, moving and deleting saved filters. */
  readonly csrfToken: string;
  /** The IANA zone of the table's times and of the Created presets (ADR-0005). */
  readonly zone: string;
  readonly onOpen: (dialog: ActivityDialog) => void;
  readonly onLocales: (locales: Locales) => void;
  readonly refreshKey: number;
  readonly headerAction: React.ReactNode;
  readonly dialogs: React.ReactNode;
}) {
  const t = useTranslations('business-activities');
  const tl = useTranslations('business-activities.list');
  const router = useRouter();
  const intlLocale = useLocale();
  const nameOf = useCallback(
    (row: ActivityRow): string => localizedEntry(row.names, intlLocale)?.text ?? row.code,
    [intlLocale],
  );
  const categories = useCategoryOptions();
  const number = useMemo(() => numberFormat(intlLocale, {}), [intlLocale]);
  const count = useCallback(
    (value: number | null) => (value === null ? t('not-set') : number.format(value)),
    [t, number],
  );

  const rowActions = useCallback(
    (row: ActivityListRow): readonly MenuItem[] => {
      const items: MenuItem[] = [];
      if (row.actions.includes('edit')) {
        items.push({
          id: 'edit',
          label: tl('actions.edit'),
          onSelect: () => router.push(activityPath(row.id)),
        });
      }
      if (row.actions.length > 0) {
        items.push({
          id: 'sellers',
          label: tl('actions.sellers'),
          onSelect: () => router.push(sellersOf(row.id)),
        });
      }
      for (const action of ['activate', 'deactivate', 'delete'] as const) {
        if (!row.actions.includes(action)) continue;
        items.push({
          id: action,
          label: tl(`actions.${action}`),
          onSelect: () => onOpen({ kind: 'retire', action, rows: [row] }),
        });
      }
      return items;
    },
    [tl, onOpen, router],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<ActivityListRow> => {
      switch (id) {
        case 'name':
          return {
            id,
            header,
            primary: true,
            cell: (row) => (
              <span className="font-semibold wrap-anywhere text-fg">
                <bdi>{nameOf(row)}</bdi>
              </span>
            ),
          };
        case 'status':
          return {
            id,
            header,
            corner: true,
            cell: (row) => (
              <Badge tone={STATUS_TONE[row.status]}>{t(`status.${row.status}`)}</Badge>
            ),
          };
        case 'code':
          return {
            id,
            header,
            cell: (row) => (
              <span className="wrap-anywhere">
                <bdi>{row.code}</bdi>
              </span>
            ),
          };
        case 'categories':
          return {
            id,
            header,
            cell: (row) => {
              const names = row.categories.map((category) => category.name ?? t('not-set'));
              if (names.length === 0) return <span aria-label={t('not-set')}>{'—'}</span>;
              const more = names.length - CATEGORY_NAMES_SHOWN;
              return (
                <span className="wrap-anywhere">
                  {listText(names.slice(0, CATEGORY_NAMES_SHOWN), intlLocale)}
                  {more > 0 ? (
                    <span className="text-fg-muted">{` ${tl('more-categories', { count: more })}`}</span>
                  ) : null}
                </span>
              );
            },
          };
        case 'sellers':
          return {
            id,
            header,
            numeric: true,
            cell: (row) =>
              row.sellerCount === null ? (
                <span aria-label={t('not-set')}>{'—'}</span>
              ) : row.sellerCount === 0 ? (
                <span>{count(0)}</span>
              ) : (
                <a
                  href={sellersOf(row.id)}
                  className="text-link underline focus-visible:outline-2 focus-visible:outline-focus"
                >
                  {count(row.sellerCount)}
                </a>
              ),
          };
        case 'products':
          return { id, header, numeric: true, cell: (row) => count(row.productCount) };
        case 'updated':
          return {
            id,
            header,
            cell: (row) => (
              <time dateTime={row.updatedAt}>
                {dateFormat(intlLocale, { timeZone: zone }).format(new Date(row.updatedAt))}
              </time>
            ),
          };
        case 'created':
          return {
            id,
            header,
            cell: (row) => (
              <time dateTime={row.createdAt}>
                {dateFormat(intlLocale, { timeZone: zone }).format(new Date(row.createdAt))}
              </time>
            ),
          };
        case 'description':
          return {
            id,
            header,
            cell: (row) =>
              row.description === null ? (
                <span aria-label={t('not-set')}>{'—'}</span>
              ) : (
                <span className="line-clamp-2 wrap-anywhere">
                  <bdi>{row.description}</bdi>
                </span>
              ),
          };
        default:
          return { id, header, cell: () => null };
      }
    },
    [t, tl, nameOf, count, zone, intlLocale],
  );

  const config: PagedListConfig<ActivityListRow> = useMemo(
    () => ({
      ns: 'business-activities.list',
      endpoint: API_ACTIVITIES,
      rowId: (row) => row.id,
      rowName: (row) => nameOf(row),
      tabs: ['all', 'active', 'inactive'],
      tabParam: 'status',
      search: { max: 100 },
      sorts: [
        {
          id: 'code',
          orders: [tl('sort.az.first'), tl('sort.az.second')],
          defaultDirection: 'asc',
        },
        {
          id: 'status',
          orders: [tl('sort.az.first'), tl('sort.az.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'sellers',
          orders: [tl('sort.count.first'), tl('sort.count.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'created',
          orders: [tl('sort.date.first'), tl('sort.date.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'updated',
          orders: [tl('sort.date.first'), tl('sort.date.second')],
          defaultDirection: 'desc',
        },
      ],
      defaultSort: 'code',
      fixedColumns: ['name'],
      optionalColumns: [
        'code',
        'description',
        'categories',
        'sellers',
        'products',
        'status',
        'updated',
        'created',
      ],
      defaultColumns: ['categories', 'sellers', 'products', 'status', 'updated'],
      columnDefs,
      rowActions,
      ...(canEdit
        ? {
            bulk: (['activate', 'deactivate', 'delete'] as const).map((action) => ({
              id: action,
              label: tl(`bulk.${action}`),
              run: (rows: readonly ActivityListRow[]) => onOpen({ kind: 'retire', action, rows }),
            })),
          }
        : {}),
      rowLink: { href: (row) => activityPath(row.id) },
      icon: 'package',
      savedKey: 'admin.catalog.business-activities',
    }),
    [tl, columnDefs, rowActions, nameOf, onOpen, canEdit],
  );
  const created = useDateFilter({
    id: 'created',
    label: tl('filter.name.created'),
    range: { from: 'createdFrom', to: 'createdTo' },
    zone,
  });
  const fields: readonly PagedFilterField[] = [
    ...(categories.length === 0
      ? []
      : [
          {
            id: 'categoryId',
            label: tl('filter.name.categoryId'),
            options: categories,
          },
        ]),
    {
      id: 'onlyWithoutCategories',
      label: tl('filter.name.onlyWithoutCategories'),
      options: [{ value: 'true', label: tl('filter.only-without-categories') }],
    },
    {
      id: 'onlyUnused',
      label: tl('filter.name.onlyUnused'),
      options: [{ value: 'true', label: tl('filter.only-unused') }],
    },
    created.field,
  ];

  return (
    <PagedSuperList
      config={config}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      fields={fields}
      dateRange={created.dateRange}
      csrfToken={csrfToken}
      refreshKey={refreshKey}
      heading={headerAction}
      dialogs={dialogs}
      onAnswer={(answer: PagedAnswer<ActivityListRow>) =>
        onLocales((answer as unknown as ActivityPage).locales)
      }
    />
  );
}

/** Levels 1 and 2 of the category tree, as filter options; empty while loading or when it fails. */
function useCategoryOptions(): readonly { readonly value: string; readonly label: string }[] {
  const [options, setOptions] = useState<readonly { value: string; label: string }[]>([]);
  useEffect(() => {
    let current = true;
    void callApi<Partial<CategoryTree>>('GET', API_CATEGORIES).then((answer) => {
      if (!current || !answer.ok || answer.body.categories === undefined) return;
      setOptions(
        answer.body.categories
          .filter((category) => category.depth <= CATEGORY_MAX_DEPTH)
          .map((category) => ({ value: category.id, label: category.name })),
      );
    });
    return () => {
      current = false;
    };
  }, []);
  return options;
}
