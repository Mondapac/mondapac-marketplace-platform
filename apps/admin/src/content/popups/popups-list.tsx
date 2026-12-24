'use client';

import { type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { callApi } from '../../api/client.ts';
import { PagedSuperList } from '../../shared/paged-list/paged-super-list.tsx';
import { useDateFilter } from '../../shared/paged-list/use-date-filter.ts';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
} from '../../shared/paged-list/types.ts';
import { shortInstantInZone } from '../../shared/format.ts';
import { PopupAttentionBadges, PopupStatusBadge } from './popup-labels.tsx';
import {
  POPUPS_API_PATH,
  POPUPS_SAVED_KEY,
  POPUP_FORMATS,
  isKnownFormat,
  isServed,
  popupPath,
  reviewPath,
  type PopupGates,
  type PopupSummary,
} from './popup-types.ts';

export type PopupDialog =
  | { readonly kind: 'preview'; readonly popup: PopupSummary }
  | { readonly kind: 'pause' | 'resume' | 'archive'; readonly popup: PopupSummary }
  | { readonly kind: 'bulk-pause' | 'bulk-archive'; readonly popups: readonly PopupSummary[] };

const VIEWS = [
  'all',
  'attention',
  'draft',
  'pending',
  'scheduled',
  'live',
  'paused',
  'ended',
  'archived',
];
const COUNT_KEYS = [
  'attention',
  'draft',
  'pending',
  'scheduled',
  'live',
  'paused',
  'ended',
  'archived',
];

/**
 * The popups of the Market as a super list: a view per status with its count, search by name, the
 * format and end-date filters, sort, column picker, saved personal and shared filters, row
 * selection with the bulk Pause and Archive, export (CSV and XLSX), page numbers or Previous and
 * Next following the Market's "List paging" setting, and the phone layout. The row Actions menu
 * offers what the signed-in admin's keys allow (the API checks every command again); the page
 * owns the dialogs.
 */
export function PopupsList({
  paging,
  accountId,
  marketId,
  zone,
  csrfToken,
  gates,
  onOpen,
  refreshKey,
  headerAction,
  dialogs,
}: {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  /** The IANA zone of the table's times and of the End presets (ADR-0005). */
  readonly zone: string;
  readonly gates: PopupGates;
  readonly onOpen: (dialog: PopupDialog) => void;
  readonly refreshKey: number;
  readonly headerAction: React.ReactNode;
  readonly dialogs: React.ReactNode;
}) {
  const t = useTranslations('content.popups');
  const tl = useTranslations('content.popups.list');
  const locale = useLocale();
  const router = useRouter();

  const rowActions = useCallback(
    (row: PopupSummary): readonly MenuItem[] => {
      const items: MenuItem[] = [];
      const archived = row.status === 'archived';
      items.push({
        id: 'open',
        label: tl(gates.edit && !archived ? 'actions.edit' : 'actions.view'),
        onSelect: () => router.push(popupPath(row.id)),
      });
      items.push({
        id: 'preview',
        label: tl('actions.preview'),
        onSelect: () => onOpen({ kind: 'preview', popup: row }),
      });
      if (gates.approve && row.status === 'pending') {
        items.push({
          id: 'review',
          label: tl('actions.review'),
          onSelect: () => router.push(reviewPath(row.id)),
        });
      }
      if (gates.pause && isServed(row.status)) {
        items.push({
          id: 'pause',
          label: tl('actions.pause'),
          onSelect: () => onOpen({ kind: 'pause', popup: row }),
        });
      }
      if (gates.approve && row.status === 'paused') {
        items.push({
          id: 'resume',
          label: tl('actions.resume'),
          onSelect: () => onOpen({ kind: 'resume', popup: row }),
        });
      }
      if (gates.edit && !archived) {
        items.push({
          id: 'archive',
          label: tl('actions.archive'),
          tone: 'critical',
          onSelect: () => onOpen({ kind: 'archive', popup: row }),
        });
      }
      return items;
    },
    [tl, gates, router, onOpen],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<PopupSummary> => {
      switch (id) {
        case 'name':
          return {
            id,
            header,
            primary: true,
            cell: (row) => (
              <span className="flex min-w-0 flex-col">
                <a
                  href={popupPath(row.id)}
                  className="font-semibold wrap-anywhere text-link underline-offset-2 hover:underline"
                >
                  {row.internalName}
                </a>
                {row.hasDraft && row.status !== 'pending' && row.status !== 'draft' ? (
                  <span className="text-sm text-fg-muted">{tl('has-draft')}</span>
                ) : null}
              </span>
            ),
          };
        case 'status':
          return {
            id,
            header,
            corner: true,
            cell: (row) => (
              <span className="flex flex-wrap items-center gap-1">
                <PopupStatusBadge status={row.status} />
                <PopupAttentionBadges attention={row.attention} />
              </span>
            ),
          };
        case 'format':
          return {
            id,
            header,
            cell: (row) => (isKnownFormat(row.format) ? t(`format.${row.format}`) : row.format),
          };
        case 'window':
          return {
            id,
            header,
            cell: (row) =>
              tl('window', {
                from: shortInstantInZone(row.startsAt, locale, zone),
                to: shortInstantInZone(row.endsAt, locale, zone),
              }),
          };
        case 'priority':
          return { id, header, numeric: true, cell: (row) => row.priority };
        default:
          return {
            id,
            header,
            cell: (row) => shortInstantInZone(row.updatedAt, locale, zone),
          };
      }
    },
    [t, tl, locale, zone],
  );

  const config: PagedListConfig<PopupSummary> = useMemo(
    () => ({
      ns: 'content.popups.list',
      endpoint: POPUPS_API_PATH,
      exportEndpoint: `${POPUPS_API_PATH}/export`,
      exportName: 'popups',
      exportKeepsSort: true,
      rowId: (row) => row.id,
      rowName: (row) => row.internalName,
      tabs: VIEWS,
      tabParam: 'view',
      search: { max: 120 },
      sorts: [
        {
          id: 'updated',
          orders: [tl('sort.date.first'), tl('sort.date.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'name',
          orders: [tl('sort.az.first'), tl('sort.az.second')],
          defaultDirection: 'asc',
        },
        {
          id: 'status',
          orders: [tl('sort.status.first'), tl('sort.status.second')],
          defaultDirection: 'asc',
        },
        {
          id: 'starts',
          orders: [tl('sort.date.first'), tl('sort.date.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'ends',
          orders: [tl('sort.date.first'), tl('sort.date.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'priority',
          orders: [tl('sort.priority.first'), tl('sort.priority.second')],
          defaultDirection: 'desc',
        },
      ],
      defaultSort: 'updated',
      fixedColumns: ['name'],
      optionalColumns: ['format', 'window', 'priority', 'updated', 'status'],
      defaultColumns: ['format', 'window', 'priority', 'status'],
      columnDefs,
      rowActions,
      rowLink: { href: (row) => popupPath(row.id), primaryHasLink: true },
      bulk: [
        ...(gates.pause
          ? [
              {
                id: 'pause',
                label: tl('bulk.pause'),
                run: (rows: readonly PopupSummary[]) => {
                  const served = rows.filter((row) => isServed(row.status));
                  onOpen({ kind: 'bulk-pause', popups: served });
                },
              },
            ]
          : []),
        ...(gates.edit
          ? [
              {
                id: 'archive',
                label: tl('bulk.archive'),
                run: (rows: readonly PopupSummary[]) => {
                  onOpen({
                    kind: 'bulk-archive',
                    popups: rows.filter((row) => row.status !== 'archived'),
                  });
                },
              },
            ]
          : []),
      ],
      icon: 'columns',
      savedKey: POPUPS_SAVED_KEY,
      savedViews: true,
    }),
    [tl, columnDefs, rowActions, gates, onOpen],
  );

  const ends = useDateFilter({
    id: 'ends',
    label: tl('filter.name.ends'),
    range: { from: 'endsFrom', to: 'endsTo' },
    zone,
  });
  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'kind',
        label: tl('filter.name.kind'),
        options: POPUP_FORMATS.map((value) => ({ value, label: t(`format.${value}`) })),
      },
      ends.field,
    ],
    [tl, t, ends.field],
  );
  const { dateRange } = ends;

  // The tab counts follow the filters (not the tab, search or page).
  const loadCounts = useCallback(
    async (filters: Readonly<Record<string, string>>) => {
      const params = new URLSearchParams();
      if (filters.kind !== undefined) params.set('kind', filters.kind);
      if (filters.ends !== undefined) {
        const range = dateRange(filters.ends);
        if (range !== null) {
          params.set('endsFrom', range.from);
          params.set('endsTo', range.to);
        }
      }
      const text = params.toString();
      const result = await callApi<{ readonly counts: Readonly<Record<string, number>> }>(
        'GET',
        `${POPUPS_API_PATH}/counts${text === '' ? '' : `?${text}`}`,
      );
      if (!result.ok) return null;
      const { counts } = result.body;
      return Object.fromEntries(
        [...COUNT_KEYS, 'all'].flatMap((key) =>
          counts[key] === undefined ? [] : [[key, counts[key]] as const],
        ),
      );
    },
    [dateRange],
  );

  return (
    <PagedSuperList
      config={config}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      fields={fields}
      dateRange={dateRange}
      loadCounts={loadCounts}
      csrfToken={csrfToken}
      refreshKey={refreshKey}
      heading={headerAction}
      dialogs={dialogs}
    />
  );
}
