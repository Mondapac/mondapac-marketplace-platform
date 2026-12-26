'use client';

import type {
  ListPagingMode,
  MenuItem,
  PagedFilterField,
  PagedListConfig,
  SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { shortInstant } from '../catalog/format.ts';
import { formatMinor } from '../price/money.ts';
import { numberFormat } from '../shared/intl.ts';
import { PagedSuperList } from '../shared/paged-super-list.tsx';
import { BudgetBar, DiscountStatusBadge } from './discount-labels.tsx';
import { canDuplicate, canEdit } from './form/discount-form.ts';
import {
  DISCOUNTS_LIST_PATH,
  DISCOUNTS_SAVED_KEY,
  DISCOUNT_STATUSES,
  DISCOUNT_TYPES,
  canPause,
  canResume,
  discountHref,
  duplicateDiscountHref,
  editDiscountHref,
  type DiscountCounts,
  type DiscountRow,
  typeOfRow,
  type DiscountTarget,
} from './types.ts';

export type DiscountDialog =
  | { readonly kind: 'pause' | 'resume'; readonly discount: DiscountTarget }
  | {
      readonly kind: 'bulk-pause';
      readonly discounts: readonly DiscountTarget[];
      /** Ticked on other pages of the list, so not in `discounts`. */
      readonly elsewhere: number;
    };

/** A cell with nothing to say. */
const NONE = '—';
const VIEWS = ['all', 'active', 'scheduled', 'paused', 'waiting', 'ended'];
/** Status right after the name: a phone card then shows it under its title. */
const COLUMNS = ['status', 'type', 'runs', 'uses', 'budget', 'created'] as const;

/**
 * The seller's own discounts as a super list (marketing plan PR 0.6): a tab per state with its
 * count, search by name or code, filters with chips, sort, column picker, saved personal and
 * shared filters, row selection with the bulk Pause, export (CSV and XLSX), page numbers or
 * Previous and Next following the Market's "List paging" setting, and the phone layout.
 */
export function DiscountsList({
  paging,
  accountId,
  marketId,
  timeZone,
  csrfToken,
  emptyAction,
  onOpen,
  onCounts,
  refreshKey,
  dialogs,
}: {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** The seller's own zone, or null when none was chosen (ADR-0005). */
  readonly timeZone: string | null;
  readonly csrfToken: string;
  readonly emptyAction: ReactNode;
  readonly onOpen: (dialog: DiscountDialog) => void;
  /** The counts just read: the page shows the budget warning. */
  readonly onCounts: (counts: DiscountCounts) => void;
  readonly refreshKey: number;
  readonly dialogs: ReactNode;
}) {
  const t = useTranslations('discounts');
  const tl = useTranslations('discounts.list');
  const locale = useLocale();
  const router = useRouter();

  const rowActions = useCallback(
    (row: DiscountRow): readonly MenuItem[] => {
      const go = (id: string, href: string): MenuItem => ({
        id,
        label: tl(`actions.${id}`),
        onSelect: () => router.push(href),
      });
      const ask = (kind: 'pause' | 'resume'): MenuItem => ({
        id: kind,
        label: tl(`actions.${kind}`),
        onSelect: () => onOpen({ kind, discount: row }),
      });
      return [
        go('view', discountHref(row.id)),
        ...(canEdit({ type: typeOfRow(row), status: row.status })
          ? [go('edit', editDiscountHref(row.id))]
          : []),
        ...(canDuplicate({ type: typeOfRow(row) })
          ? [go('duplicate', duplicateDiscountHref(row.id))]
          : []),
        ...(canPause(row.status) ? [ask('pause')] : []),
        ...(canResume(row.status, row.pausedBy) ? [ask('resume')] : []),
      ];
    },
    [tl, router, onOpen],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<DiscountRow> => {
      switch (id) {
        case 'name':
          return {
            id,
            header,
            primary: true,
            headClassName: 'min-w-44',
            cell: (row) => (
              <span className="flex min-w-0 flex-col">
                <a
                  href={discountHref(row.id)}
                  className="font-semibold wrap-anywhere text-link underline-offset-2 hover:underline"
                >
                  <bdi>{row.name}</bdi>
                </a>
                {row.code === null ? null : (
                  <span className="text-sm wrap-anywhere text-fg-muted" dir="ltr">
                    {row.code}
                  </span>
                )}
              </span>
            ),
          };
        case 'status':
          return {
            id,
            header,
            corner: true,
            cell: (row) => <DiscountStatusBadge status={row.status} pausedBy={row.pausedBy} />,
          };
        case 'type':
          return { id, header, cell: (row) => t(`type.${typeOfRow(row)}`) };
        case 'runs':
          return {
            id,
            header,
            headClassName: 'min-w-40',
            cell: ({ startsAt, endsAt }) => {
              const from = shortInstant(startsAt, locale, timeZone);
              return endsAt === null
                ? t('runs.open', { from })
                : t('runs.window', { from, to: shortInstant(endsAt, locale, timeZone) });
            },
          };
        case 'uses':
          return {
            id,
            header,
            numeric: true,
            cell: (row) => numberFormat(locale, {}).format(row.usesCount),
          };
        case 'budget':
          return {
            id,
            header,
            headClassName: 'min-w-44',
            cell: ({ name, currency, budgetMinor, spentMinor, budgetUse }) =>
              budgetMinor !== null && budgetUse !== null ? (
                <BudgetBar
                  name={name}
                  currency={currency}
                  budgetMinor={budgetMinor}
                  spentMinor={spentMinor}
                  use={budgetUse}
                />
              ) : spentMinor === '0' ? (
                NONE
              ) : (
                t('budget.no-limit', { spent: formatMinor(spentMinor, currency, locale) })
              ),
          };
        default:
          return { id, header, cell: (row) => shortInstant(row.createdAt, locale, timeZone) };
      }
    },
    [t, locale, timeZone],
  );

  const config: PagedListConfig<DiscountRow> = useMemo(() => {
    const orders = (id: string) => [tl(`sort.${id}.first`), tl(`sort.${id}.second`)] as const;
    return {
      ns: 'discounts.list',
      endpoint: DISCOUNTS_LIST_PATH,
      exportEndpoint: `${DISCOUNTS_LIST_PATH}/export`,
      exportName: 'discounts',
      exportKeepsSort: true,
      exportSelected: true,
      exportColumns: Object.fromEntries(COLUMNS.map((id) => [id, null])),
      rowId: (row) => row.id,
      rowName: (row) => row.name,
      tabs: VIEWS,
      tabParam: 'view',
      search: { max: 100 },
      sorts: [
        { id: 'created', orders: orders('date'), defaultDirection: 'desc' },
        { id: 'name', orders: orders('az'), defaultDirection: 'asc' },
        { id: 'starts', orders: orders('date'), defaultDirection: 'desc' },
        { id: 'ends', orders: orders('ends'), defaultDirection: 'asc' },
        { id: 'uses', orders: orders('uses'), defaultDirection: 'desc' },
      ],
      defaultSort: 'created',
      fixedColumns: ['name'],
      optionalColumns: COLUMNS,
      defaultColumns: COLUMNS.filter((id) => id !== 'created'),
      columnDefs,
      rowActions,
      rowLink: { href: (row) => discountHref(row.id), primaryHasLink: true },
      quickFilters: [{ field: 'budget', value: 'warning' }],
      bulk: [
        {
          id: 'pause',
          label: tl('bulk.pause'),
          run: (rows, elsewhere) => onOpen({ kind: 'bulk-pause', discounts: rows, elsewhere }),
        },
      ],
      icon: 'package',
      emptyAction,
      savedKey: DISCOUNTS_SAVED_KEY,
      savedViews: true,
    };
  }, [tl, columnDefs, rowActions, emptyAction, onOpen]);

  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'type',
        label: tl('filter.name.type'),
        options: DISCOUNT_TYPES.map((value) => ({ value, label: t(`type.${value}`) })),
      },
      {
        id: 'status',
        label: tl('filter.name.status'),
        options: DISCOUNT_STATUSES.map((value) => ({ value, label: t(`status.${value}`) })),
      },
      {
        id: 'budget',
        label: tl('filter.name.budget'),
        options: [{ value: 'warning', label: tl('filter.budget-warning') }],
      },
    ],
    [t, tl],
  );

  // The tab counts follow the filters (not the tab, search or page).
  const loadCounts = useCallback(
    async (filters: Readonly<Record<string, string>>) => {
      const text = new URLSearchParams(filters).toString();
      const result = await callApi<DiscountCounts>(
        'GET',
        `${DISCOUNTS_LIST_PATH}/counts${text === '' ? '' : `?${text}`}`,
      );
      if (!result.ok) return null;
      onCounts(result.body);
      return result.body.counts;
    },
    [onCounts],
  );

  return (
    <PagedSuperList<DiscountRow>
      config={config}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      fields={fields}
      loadCounts={loadCounts}
      csrfToken={csrfToken}
      refreshKey={refreshKey}
      dialogs={dialogs}
    />
  );
}
