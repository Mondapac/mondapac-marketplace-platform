'use client';

import { type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { callApi } from '../../api/client.ts';
import { shortInstantInZone } from '../../shared/format.ts';
import { PagedSuperList } from '../../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
} from '../../shared/paged-list/types.ts';
import { HiddenByCampaign } from '../campaign-dates/campaign-notes.tsx';
import { createContentCampaignsStore } from '../campaign-dates/content-campaigns.ts';
import { ShowcaseStatusBadge } from './showcase-labels.tsx';
import { ShowcaseStatCell } from './showcase-performance.tsx';
import { LIST_STATS_DAYS, createShowcaseStatsStore, statsSpan } from './showcase-stats.ts';
import {
  SHOWCASES_API_PATH,
  SHOWCASES_SAVED_KEY,
  SHOWCASE_CONTENTS,
  SHOWCASE_LAYOUTS,
  SHOWCASE_PAGE_READY,
  USED_FILTERS,
  isKnownContent,
  isKnownLayout,
  isServed,
  showcasePath,
  type ShowcaseGates,
  type ShowcaseSummary,
} from './showcase-types.ts';

export type ShowcaseDialog =
  | {
      readonly kind: 'publish' | 'pause' | 'resume' | 'archive' | 'duplicate';
      readonly showcase: ShowcaseSummary;
    }
  | {
      readonly kind: 'bulk-pause' | 'bulk-archive';
      readonly showcases: readonly ShowcaseSummary[];
    };

const VIEWS = ['all', 'draft', 'scheduled', 'live', 'paused', 'ended', 'archived'];
const COUNT_KEYS = ['draft', 'scheduled', 'live', 'paused', 'ended', 'archived'];

/**
 * The showcases of the Market as a super list: a view per status with its count, search by name,
 * the content, layout and "used on a page" filters, sort, column picker, saved personal and shared
 * filters, row selection with the bulk Pause and Archive, export (CSV and XLSX), page numbers or
 * Previous and Next following the Market's "List paging" setting, and the phone layout. The row
 * Actions menu offers what the signed-in admin's keys allow (the API checks every command again);
 * the page owns the dialogs. Views and Clicks (last 30 UTC days, approximate) come from engagement
 * in one read per page; they are not sortable or exported (FE-20261222-showcase-stats-list-sort).
 */
export function ShowcasesList({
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
  /** The IANA zone of the table's times (ADR-0005). */
  readonly zone: string;
  readonly gates: ShowcaseGates;
  readonly onOpen: (dialog: ShowcaseDialog) => void;
  readonly refreshKey: number;
  readonly headerAction: React.ReactNode;
  readonly dialogs: React.ReactNode;
}) {
  const t = useTranslations('content.showcases');
  const tl = useTranslations('content.showcases.list');
  const locale = useLocale();
  const router = useRouter();
  // The views and clicks of the rows drawn, one read per page; read again with the list.
  const stats = useMemo(() => createShowcaseStatsStore(statsSpan(LIST_STATS_DAYS)), [refreshKey]);

  // The campaigns that decide when those rows show, in the same way.
  const campaigns = useMemo(() => createContentCampaignsStore('SHOWCASE'), [refreshKey]);

  const rowActions = useCallback(
    (row: ShowcaseSummary): readonly MenuItem[] => {
      const items: MenuItem[] = [];
      const archived = row.status === 'archived';
      if (SHOWCASE_PAGE_READY) {
        items.push({
          id: 'open',
          label: tl(gates.edit && !archived ? 'actions.edit' : 'actions.view'),
          onSelect: () => router.push(showcasePath(row.id)),
        });
      }
      if (gates.publish && row.hasDraft && !archived) {
        items.push({
          id: 'publish',
          label: tl('actions.publish'),
          onSelect: () => onOpen({ kind: 'publish', showcase: row }),
        });
      }
      if (gates.pause && isServed(row.status)) {
        items.push({
          id: 'pause',
          label: tl('actions.pause'),
          onSelect: () => onOpen({ kind: 'pause', showcase: row }),
        });
      }
      if (gates.publish && row.status === 'paused') {
        items.push({
          id: 'resume',
          label: tl('actions.resume'),
          onSelect: () => onOpen({ kind: 'resume', showcase: row }),
        });
      }
      if (gates.edit) {
        items.push({
          id: 'duplicate',
          label: tl('actions.duplicate'),
          onSelect: () => onOpen({ kind: 'duplicate', showcase: row }),
        });
      }
      if (gates.publish && !archived) {
        items.push({
          id: 'archive',
          label: tl('actions.archive'),
          tone: 'critical',
          onSelect: () => onOpen({ kind: 'archive', showcase: row }),
        });
      }
      return items;
    },
    [tl, gates, router, onOpen],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<ShowcaseSummary> => {
      switch (id) {
        case 'name':
          return {
            id,
            header,
            primary: true,
            cell: (row) => (
              <span className="flex min-w-0 flex-col">
                {SHOWCASE_PAGE_READY ? (
                  <a
                    href={showcasePath(row.id)}
                    className="font-semibold wrap-anywhere text-link underline-offset-2 hover:underline"
                  >
                    <bdi>{row.internalName}</bdi>
                  </a>
                ) : (
                  <span className="font-semibold wrap-anywhere">
                    <bdi>{row.internalName}</bdi>
                  </span>
                )}
                {row.hasDraft && row.status !== 'draft' ? (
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
                <ShowcaseStatusBadge status={row.status} />
                {row.status === 'live' ? (
                  <HiddenByCampaign store={campaigns} id={row.id} zone={zone} />
                ) : null}
              </span>
            ),
          };
        case 'content':
          return {
            id,
            header,
            cell: (row) =>
              isKnownContent(row.content) ? t(`content.${row.content}`) : row.content,
          };
        case 'layout':
          return {
            id,
            header,
            cell: (row) =>
              row.layout === null
                ? '-'
                : isKnownLayout(row.layout)
                  ? t(`layout.${row.layout}`)
                  : row.layout,
          };
        case 'pages':
          return {
            id,
            header,
            cell: (row) =>
              row.publishedPages + row.draftPages === 0
                ? tl('pages.none')
                : row.draftPages === 0
                  ? tl('pages.live', { live: row.publishedPages })
                  : row.publishedPages === 0
                    ? tl('pages.draft', { draft: row.draftPages })
                    : tl('pages.both', { live: row.publishedPages, draft: row.draftPages }),
          };
        case 'window':
          return {
            id,
            header,
            cell: (row) =>
              row.startsAt === null && row.endsAt === null
                ? tl('window.open')
                : tl('window.range', {
                    from: shortInstantInZone(row.startsAt, locale, zone),
                    to: shortInstantInZone(row.endsAt, locale, zone),
                  }),
          };
        case 'views':
        case 'clicks':
        case 'cart-adds':
        case 'fallback':
          return {
            id,
            header,
            cell: (row) => (
              <ShowcaseStatCell
                store={stats}
                showcaseId={row.id}
                kind={
                  id === 'views'
                    ? 'impressions'
                    : id === 'clicks'
                      ? 'clicks'
                      : id === 'cart-adds'
                        ? 'cartAdds'
                        : 'fallbackRate'
                }
              />
            ),
          };
        default:
          return {
            id,
            header,
            cell: (row) => shortInstantInZone(row.updatedAt, locale, zone),
          };
      }
    },
    [t, tl, locale, zone, stats, campaigns],
  );

  const config: PagedListConfig<ShowcaseSummary> = useMemo(
    () => ({
      ns: 'content.showcases.list',
      endpoint: SHOWCASES_API_PATH,
      exportEndpoint: `${SHOWCASES_API_PATH}/export`,
      exportName: 'showcases',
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
      ],
      defaultSort: 'updated',
      fixedColumns: ['name'],
      optionalColumns: [
        'content',
        'layout',
        'pages',
        'window',
        'views',
        'clicks',
        'cart-adds',
        'fallback',
        'updated',
        'status',
      ],
      defaultColumns: [
        'content',
        'layout',
        'pages',
        'window',
        'views',
        'clicks',
        'fallback',
        'status',
      ],
      columnDefs,
      rowActions,
      ...(SHOWCASE_PAGE_READY
        ? {
            rowLink: { href: (row: ShowcaseSummary) => showcasePath(row.id), primaryHasLink: true },
          }
        : {}),
      bulk: [
        ...(gates.pause
          ? [
              {
                id: 'pause',
                label: tl('bulk.pause'),
                run: (rows: readonly ShowcaseSummary[]) => {
                  onOpen({
                    kind: 'bulk-pause',
                    showcases: rows.filter((row) => isServed(row.status)),
                  });
                },
              },
            ]
          : []),
        ...(gates.publish
          ? [
              {
                id: 'archive',
                label: tl('bulk.archive'),
                run: (rows: readonly ShowcaseSummary[]) => {
                  onOpen({
                    kind: 'bulk-archive',
                    showcases: rows.filter((row) => row.status !== 'archived'),
                  });
                },
              },
            ]
          : []),
      ],
      icon: 'columns',
      savedKey: SHOWCASES_SAVED_KEY,
      savedViews: true,
    }),
    [tl, columnDefs, rowActions, gates, onOpen],
  );

  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'content',
        label: tl('filter.name.content'),
        options: SHOWCASE_CONTENTS.map((value) => ({ value, label: t(`content.${value}`) })),
      },
      {
        id: 'layout',
        label: tl('filter.name.layout'),
        options: SHOWCASE_LAYOUTS.map((value) => ({ value, label: t(`layout.${value}`) })),
      },
      {
        id: 'used',
        label: tl('filter.name.used'),
        options: USED_FILTERS.map((value) => ({ value, label: tl(`filter.used.${value}`) })),
      },
    ],
    [tl, t],
  );

  // The tab counts follow the filters (not the tab, search or page).
  const loadCounts = useCallback(async (filters: Readonly<Record<string, string>>) => {
    const params = new URLSearchParams();
    for (const key of ['content', 'layout', 'used']) {
      const value = filters[key];
      if (value !== undefined) params.set(key, value);
    }
    const text = params.toString();
    const result = await callApi<{ readonly counts: Readonly<Record<string, number>> }>(
      'GET',
      `${SHOWCASES_API_PATH}/counts${text === '' ? '' : `?${text}`}`,
    );
    if (!result.ok) return null;
    const { counts } = result.body;
    return Object.fromEntries(
      [...COUNT_KEYS, 'all'].flatMap((key) =>
        counts[key] === undefined ? [] : [[key, counts[key]] as const],
      ),
    );
  }, []);

  return (
    <PagedSuperList
      config={config}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      fields={fields}
      loadCounts={loadCounts}
      csrfToken={csrfToken}
      refreshKey={refreshKey}
      heading={headerAction}
      dialogs={dialogs}
    />
  );
}
