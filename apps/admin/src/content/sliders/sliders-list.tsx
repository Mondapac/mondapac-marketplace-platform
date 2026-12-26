'use client';

import { Badge, Button, PageHeader, type MenuItem, type SuperColumn, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { shortInstantInZone } from '../../shared/format.ts';
import { listText, numberFormat, partsText } from '../../shared/intl.ts';
import { PagedSuperList } from '../../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
} from '../../shared/paged-list/types.ts';
import {
  ArchiveSliderDialog,
  CopyToMarketDialog,
  CreateSliderDialog,
  PauseSliderDialog,
  RenameSliderDialog,
} from './slider-dialogs.tsx';
import { SliderBulkDialog, bulkSlidersOf } from './slider-bulk-dialog.tsx';
import {
  LIST_STATS_DAYS,
  clickRate,
  readSliderStats,
  statsSpan,
  type SliderStats,
} from './slider-stats.ts';
import {
  SLIDERS_API_PATH,
  SLIDERS_LIST_API_PATH,
  SLIDERS_PATH,
  SLIDERS_SAVED_KEY,
  SLIDERS_SCHEDULE_PATH,
  VIEWS,
  type SliderGates,
  type SliderList,
  type SliderRow,
  type SliderStatus,
} from './slider-types.ts';

const TONES = {
  draft: 'neutral',
  published: 'success',
  changed: 'success',
  paused: 'attention',
} as const;

export function SliderStatusBadges({
  status,
  submitted,
}: {
  readonly status: SliderStatus;
  readonly submitted: boolean;
}) {
  const t = useTranslations('content.sliders.state');
  return (
    <>
      <Badge tone={TONES[status]}>{t(status === 'changed' ? 'published' : status)}</Badge>
      {status === 'changed' ? <Badge tone="attention">{t('changed')}</Badge> : null}
      {submitted ? <Badge tone="info">{t('submitted')}</Badge> : null}
    </>
  );
}

/**
 * The list's Views and Click rate over the last {@link LIST_STATS_DAYS} UTC days: one read for the
 * whole list (a Market holds at most 100 sliders, the route's cap).
 */
function useListStats(
  rows: readonly SliderRow[],
): ReadonlyMap<string, SliderStats> | 'loading' | 'failed' {
  const ids = rows.map((row) => row.id).join(',');
  const [stats, setStats] = useState<{
    readonly ids: string;
    readonly value: ReadonlyMap<string, SliderStats> | 'failed';
  } | null>(null);
  useEffect(() => {
    let current = true;
    const asked = ids === '' ? [] : ids.split(',');
    void readSliderStats(asked, statsSpan(LIST_STATS_DAYS))
      .catch(() => null)
      .then((answer) => {
        if (current) setStats({ ids, value: answer ?? 'failed' });
      });
    return () => {
      current = false;
    };
  }, [ids]);
  return stats === null || stats.ids !== ids ? 'loading' : stats.value;
}

type Dialogue =
  | { readonly kind: 'create' }
  | { readonly kind: 'bulk-pause' | 'bulk-archive'; readonly sliders: readonly SliderRow[] }
  | {
      readonly kind: 'copy' | 'to-market' | 'rename' | 'pause' | 'resume' | 'archive';
      readonly slider: SliderRow;
    }
  | null;

const TABS = ['all', 'live', 'needs-attention', 'draft', 'paused'];
const FILTER_KEYS = ['kind', 'used', 'changes'] as const;

/**
 * CMS › Sliders as a super list (slider design v5, phase 3, PR 3.1): a view per state with its
 * count, one search over the names and the words of the slides, the View, "On a page" and
 * "Unpublished changes" filters, sort, column picker, saved personal and shared filters, row
 * selection with the export, page numbers or Previous and Next by the Market's "List paging"
 * setting, and the phone layout. Schedule and Create slider sit in the title row. The whole library
 * (`list`, at most 100) is read beside it for Create's "copy from" and the Market's limit.
 */
export function SlidersList({
  list,
  gates,
  csrfToken,
  zone,
  paging,
  accountId,
  marketId,
}: {
  readonly list: SliderList;
  readonly gates: SliderGates;
  readonly csrfToken: string;
  readonly zone: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
}) {
  const t = useTranslations('content.sliders');
  const tl = useTranslations('content.sliders.table');
  const locale = useLocale();
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialogue>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const close = () => setDialog(null);
  const done = (text: string) => {
    close();
    toast.success(text);
    setRefreshKey((n) => n + 1);
    router.refresh();
  };
  const full = list.items.length >= list.limits.sliders;
  // Views and Click rate (stats 4.1) for the whole library, read once (at most 100 sliders).
  const stats = useListStats(list.items);
  const numbers = useMemo(() => numberFormat(locale), [locale]);
  const percent = useMemo(
    () => numberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }),
    [locale],
  );
  const statText = useCallback(
    (id: string, kind: 'views' | 'rate') => {
      if (stats === 'loading') return '…';
      if (stats === 'failed') return t('stats.failed-short');
      const entry = stats.get(id);
      if (kind === 'views') return numbers.format(entry?.impressions ?? 0);
      const rate = entry === undefined ? null : clickRate(entry);
      return rate === null ? '-' : percent.format(rate);
    },
    [stats, t, numbers, percent],
  );
  const fullReason = t('list.full', { max: list.limits.sliders });

  const rowActions = useCallback(
    (slider: SliderRow): readonly MenuItem[] => {
      const paused = slider.status === 'paused';
      // Buyers may see it: the API wants it paused first.
      const live = slider.publishedVersion !== null && !paused;
      const open = (kind: 'copy' | 'to-market' | 'rename' | 'pause' | 'resume' | 'archive') => () =>
        setDialog({ kind, slider });
      return [
        {
          id: 'edit',
          label: gates.canEdit ? t('list.edit') : t('list.view'),
          onSelect: () => router.push(`${SLIDERS_PATH}/${slider.id}`),
        },
        ...(gates.canEdit
          ? [
              {
                id: 'copy',
                label: t('list.copy'),
                disabled: full,
                ...(full ? { reason: fullReason } : {}),
                onSelect: open('copy'),
              },
              { id: 'rename', label: t('list.rename'), onSelect: open('rename') },
            ]
          : []),
        { id: 'to-market', label: t('list.to-market'), onSelect: open('to-market') },
        ...(live && gates.canPause
          ? [{ id: 'pause', label: t('pause.open'), onSelect: open('pause') }]
          : []),
        ...(paused && gates.canPublish
          ? [{ id: 'resume', label: t('resume.open'), onSelect: open('resume') }]
          : []),
        ...(gates.canEdit
          ? [
              {
                id: 'archive',
                label: t('list.archive'),
                tone: 'critical' as const,
                disabled: live,
                ...(live ? { reason: t('archive.pause-first') } : {}),
                onSelect: open('archive'),
              },
            ]
          : []),
      ];
    },
    [t, gates, router, full, fullReason],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<SliderRow> => {
      switch (id) {
        case 'name':
          return {
            id,
            header,
            primary: true,
            cell: (row) => (
              <Link
                className="font-semibold wrap-anywhere text-link underline-offset-2 hover:underline"
                href={`${SLIDERS_PATH}/${row.id}`}
              >
                <bdi>{row.name}</bdi>
              </Link>
            ),
          };
        case 'status':
          return {
            id,
            header,
            corner: true,
            cell: (row) => (
              <span className="flex flex-wrap gap-1.5">
                <SliderStatusBadges status={row.status} submitted={row.submitted} />
                {row.warnings > 0 ? (
                  <Badge tone="attention">{t('list.attention', { count: row.warnings })}</Badge>
                ) : null}
              </span>
            ),
          };
        case 'view':
          return { id, header, cell: (row) => t(`view.${row.view}`) };
        case 'slides':
          return { id, header, cell: (row) => t('list.live', row.slides) };
        case 'page':
          return { id, header, cell: (row) => tl(row.onPage === true ? 'page.yes' : 'page.no') };
        case 'views':
        case 'rate':
          return {
            id,
            header,
            cell: (row) => <span className="tabular-nums">{statText(row.id, id)}</span>,
          };
        case 'next':
          return {
            id,
            header,
            cell: (row) => {
              const next = row.nextChange ?? null;
              if (next === null) return tl('next.none');
              const changes = listText(
                [
                  next.starts > 0 ? tl('next.starts', { count: next.starts }) : null,
                  next.ends > 0 ? tl('next.ends', { count: next.ends }) : null,
                ].filter((part) => part !== null),
                locale,
              );
              return tl('next.text', {
                at: shortInstantInZone(next.at, locale, zone, true),
                changes,
              });
            },
          };
        default:
          return {
            id,
            header,
            cell: (row) =>
              partsText(
                [
                  shortInstantInZone(row.updatedAt, locale, zone, true),
                  row.updatedBy.displayName,
                ].filter((part) => part !== null),
                locale,
                ', ',
              ),
          };
      }
    },
    [t, tl, locale, zone, statText],
  );

  const config: PagedListConfig<SliderRow> = useMemo(
    () => ({
      ns: 'content.sliders.table',
      endpoint: SLIDERS_LIST_API_PATH,
      exportEndpoint: `${SLIDERS_API_PATH}/export`,
      exportName: 'sliders',
      exportKeepsSort: true,
      rowId: (row) => row.id,
      rowName: (row) => row.name,
      tabs: TABS,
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
          id: 'live',
          orders: [tl('sort.count.first'), tl('sort.count.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'next',
          orders: [tl('sort.soon.first'), tl('sort.soon.second')],
          defaultDirection: 'asc',
        },
      ],
      defaultSort: 'updated',
      fixedColumns: ['name'],
      optionalColumns: ['view', 'slides', 'page', 'status', 'next', 'updated', 'views', 'rate'],
      defaultColumns: ['view', 'slides', 'status', 'next', 'updated', 'views', 'rate'],
      columnDefs,
      rowActions,
      rowLink: { href: (row: SliderRow) => `${SLIDERS_PATH}/${row.id}`, primaryHasLink: true },
      bulk: [
        ...(gates.canPause
          ? [
              {
                id: 'pause',
                label: tl('bulk.pause'),
                run: (rows: readonly SliderRow[]) =>
                  setDialog({ kind: 'bulk-pause', sliders: bulkSlidersOf('pause', rows) }),
              },
            ]
          : []),
        ...(gates.canEdit
          ? [
              {
                id: 'archive',
                label: tl('bulk.archive'),
                run: (rows: readonly SliderRow[]) =>
                  setDialog({ kind: 'bulk-archive', sliders: bulkSlidersOf('archive', rows) }),
              },
            ]
          : []),
      ],
      icon: 'columns',
      savedKey: SLIDERS_SAVED_KEY,
      savedViews: true,
    }),
    [tl, columnDefs, rowActions, gates],
  );

  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'kind',
        label: tl('filter.name.kind'),
        options: VIEWS.map((value) => ({ value, label: t(`view.${value}`) })),
      },
      {
        id: 'used',
        label: tl('filter.name.used'),
        options: (['used', 'unused'] as const).map((value) => ({
          value,
          label: tl(`filter.used.${value}`),
        })),
      },
      {
        id: 'changes',
        label: tl('filter.name.changes'),
        options: [{ value: 'yes', label: tl('filter.changes.yes') }],
      },
    ],
    [t, tl],
  );

  // The tab counts follow the search box's filters (not the tab or the page).
  const loadCounts = useCallback(async (filters: Readonly<Record<string, string>>) => {
    const params = new URLSearchParams();
    for (const key of FILTER_KEYS) {
      const value = filters[key];
      if (value !== undefined) params.set(key, value);
    }
    const text = params.toString();
    const result = await callApi<{ readonly counts: Readonly<Record<string, number>> }>(
      'GET',
      `${SLIDERS_API_PATH}/counts${text === '' ? '' : `?${text}`}`,
    );
    return result.ok ? result.body.counts : null;
  }, []);

  const newButton = gates.canEdit ? (
    <Button
      softDisabled={full}
      aria-describedby={full ? 'sliders-full' : undefined}
      onClick={() => {
        if (!full) setDialog({ kind: 'create' });
      }}
    >
      {t('list.new')}
    </Button>
  ) : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t('title')}
        actions={
          <>
            <Button variant="secondary" onClick={() => router.push(SLIDERS_SCHEDULE_PATH)}>
              {t('list.schedule')}
            </Button>
            {newButton}
          </>
        }
      />
      {full ? (
        <p id="sliders-full" className="m-0 text-sm text-fg-muted">
          {fullReason}
        </p>
      ) : null}
      <PagedSuperList
        config={config}
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        fields={fields}
        loadCounts={loadCounts}
        csrfToken={csrfToken}
        refreshKey={refreshKey}
        dialogs={
          <>
            {dialog?.kind === 'create' || dialog?.kind === 'copy' ? (
              <CreateSliderDialog
                source={dialog.kind === 'copy' ? dialog.slider : undefined}
                sliders={list.items}
                csrfToken={csrfToken}
                onClose={close}
              />
            ) : null}
            {dialog?.kind === 'to-market' ? (
              <CopyToMarketDialog slider={dialog.slider} onClose={close} />
            ) : null}
            {dialog?.kind === 'rename' ? (
              <RenameSliderDialog
                slider={dialog.slider}
                csrfToken={csrfToken}
                onClose={close}
                onDone={() => done(t('rename.done'))}
              />
            ) : null}
            {dialog?.kind === 'pause' || dialog?.kind === 'resume' ? (
              <PauseSliderDialog
                slider={dialog.slider}
                resume={dialog.kind === 'resume'}
                csrfToken={csrfToken}
                onClose={close}
                onDone={() => done(t(`${dialog.kind}.done`))}
              />
            ) : null}
            {dialog?.kind === 'bulk-pause' || dialog?.kind === 'bulk-archive' ? (
              <SliderBulkDialog
                kind={dialog.kind === 'bulk-pause' ? 'pause' : 'archive'}
                sliders={dialog.sliders}
                csrfToken={csrfToken}
                onClose={close}
                onFinished={() => {
                  setRefreshKey((n) => n + 1);
                  router.refresh();
                }}
              />
            ) : null}
            {dialog?.kind === 'archive' ? (
              <ArchiveSliderDialog
                slider={dialog.slider}
                csrfToken={csrfToken}
                onClose={close}
                onDone={() => done(t('archive.done'))}
              />
            ) : null}
          </>
        }
      />
    </div>
  );
}
