'use client';

import { Badge, type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { callApi } from '../../api/client.ts';
import { numberFormat } from '../../shared/intl.ts';
import { PagedSuperList } from '../../shared/paged-list/paged-super-list.tsx';
import { useDateFilter } from '../../shared/paged-list/use-date-filter.ts';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
} from '../../shared/paged-list/types.ts';
import { shortInstantInZone } from '../../shared/format.ts';
import { HiddenByCampaign } from '../campaign-dates/campaign-notes.tsx';
import { createContentCampaignsStore } from '../campaign-dates/content-campaigns.ts';
import { PopupAttentionBadges, PopupStatusBadge } from './popup-labels.tsx';
import { hasUnknown, usePopupRowTexts } from './popup-row-texts.ts';
import { shareOf } from './popup-stats.ts';
import {
  POPUPS_API_PATH,
  POPUPS_SAVED_KEY,
  POPUP_FORMATS,
  isKnownFormat,
  isServed,
  popupPath,
  reviewPath,
  type PopupGates,
  type PopupRow,
  type PopupSummary,
} from './popup-types.ts';

export type PopupDialog =
  | { readonly kind: 'preview'; readonly popup: PopupSummary }
  | { readonly kind: 'pause' | 'resume' | 'duplicate' | 'archive'; readonly popup: PopupSummary }
  | { readonly kind: 'bulk-pause' | 'bulk-archive'; readonly popups: readonly PopupSummary[] };

/** A cell with nothing to say. */
const NONE = '—';
/** Buyers were never shown these, so no views is not a finding. */
const NOT_YET: ReadonlySet<string> = new Set(['draft', 'pending', 'scheduled']);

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
 * The popups of the Market as a super list: a view per status with its count, a Needs attention
 * view, where each popup is shown, its offer, its approximate views and click rate of the last 7
 * days and why it needs a person (popup upgrade PR 3.6), search by name, the format and end-date filters, sort, column picker, saved personal and shared filters, row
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
    (row: PopupRow): readonly MenuItem[] => {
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
      if (gates.edit) {
        items.push({
          id: 'duplicate',
          label: tl('actions.duplicate'),
          onSelect: () => onOpen({ kind: 'duplicate', popup: row }),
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

  // The campaigns that decide when the rows drawn show, one read per page; again with the list.
  const campaigns = useMemo(() => createContentCampaignsStore('POPUP'), [refreshKey]);
  const texts = usePopupRowTexts(zone);
  const numbers = useMemo(() => numberFormat(locale), [locale]);
  const percent = useMemo(
    () => numberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }),
    [locale],
  );
  const formatOf = useCallback(
    (row: PopupRow) =>
      row.layout === 'sign-up'
        ? t('format.sign-up')
        : isKnownFormat(row.format)
          ? t(`format.${row.format}`)
          : row.format,
    [t],
  );
  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<PopupRow> => {
      switch (id) {
        case 'name':
          return {
            id,
            header,
            primary: true,
            headClassName: 'min-w-36',
            cell: (row) => (
              <span className="flex min-w-0 flex-col">
                <a
                  href={popupPath(row.id)}
                  className="font-semibold wrap-anywhere text-link underline-offset-2 hover:underline"
                >
                  <bdi>{row.internalName}</bdi>
                </a>
                <span className="text-sm text-fg-muted">{formatOf(row)}</span>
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
              <span className="flex flex-col items-start gap-1">
                <PopupStatusBadge status={row.status} />
                {row.status === 'live' ? (
                  <HiddenByCampaign store={campaigns} id={row.id} zone={zone} />
                ) : null}
              </span>
            ),
          };
        case 'attention':
          return {
            id,
            header,
            cell: (row) =>
              row.attention.length === 0 && !hasUnknown(row) ? (
                NONE
              ) : (
                <span className="flex flex-wrap items-center gap-1">
                  <PopupAttentionBadges reasons={texts.attention(row)} />
                  {hasUnknown(row) ? (
                    <span title={t('unknown-help')}>
                      <Badge tone="neutral">{t('unknown')}</Badge>
                    </span>
                  ) : null}
                </span>
              ),
          };
        case 'where':
          return {
            id,
            header,
            headClassName: 'min-w-36',
            cell: (row) =>
              row.where === null ? (
                t('unknown')
              ) : (
                <span className="flex min-w-0 flex-col">
                  <span className="wrap-anywhere">{texts.pages(row.where)}</span>
                  {row.devices === 'desktop' || row.devices === 'mobile' ? (
                    <span className="text-sm text-fg-muted">
                      {t(`where.device.${row.devices}`)}
                    </span>
                  ) : null}
                </span>
              ),
          };
        case 'offer':
          return {
            id,
            header,
            cell: (row) => (row.offer === null ? NONE : texts.offer(row.offer)),
          };
        case 'views':
          return {
            id,
            header,
            numeric: true,
            cell: (row) => {
              if (row.views === null) return t('unknown');
              if (row.views.shown === 0) return NOT_YET.has(row.status) ? NONE : numbers.format(0);
              return tl('about', { count: numbers.format(row.views.shown) });
            },
          };
        case 'rate':
          return {
            id,
            header,
            numeric: true,
            cell: (row) => {
              if (row.views === null) return t('unknown');
              const share = shareOf(row.views.used, row.views.shown);
              return share === null ? NONE : percent.format(share);
            },
          };
        case 'format':
          return {
            id,
            header,
            cell: formatOf,
          };
        case 'window':
          return {
            id,
            header,
            headClassName: 'min-w-40',
            cell: (row) =>
              tl(row.noEnd === true ? 'window-no-end' : 'window', {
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
    [t, tl, locale, zone, texts, numbers, percent, formatOf, campaigns],
  );

  const config: PagedListConfig<PopupRow> = useMemo(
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
        {
          id: 'views',
          orders: [tl('sort.views.first'), tl('sort.views.second')],
          defaultDirection: 'desc',
        },
      ],
      defaultSort: 'updated',
      fixedColumns: ['name'],
      optionalColumns: [
        'where',
        'offer',
        'window',
        'views',
        'rate',
        'status',
        'attention',
        'format',
        'priority',
        'updated',
      ],
      defaultColumns: ['where', 'offer', 'window', 'views', 'rate', 'status', 'attention'],
      columnDefs,
      rowActions,
      rowLink: { href: (row) => popupPath(row.id), primaryHasLink: true },
      bulk: [
        ...(gates.pause
          ? [
              {
                id: 'pause',
                label: tl('bulk.pause'),
                run: (rows: readonly PopupRow[]) => {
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
                run: (rows: readonly PopupRow[]) => {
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
        options: [...POPUP_FORMATS, 'sign-up' as const].map((value) => ({
          value,
          label: t(`format.${value}`),
        })),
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
