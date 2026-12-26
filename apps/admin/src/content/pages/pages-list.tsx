'use client';

import { Badge, type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { shortInstantInZone } from '../../shared/format.ts';
import { PagedSuperList } from '../../shared/paged-list/paged-super-list.tsx';
import { useDateFilter } from '../../shared/paged-list/use-date-filter.ts';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
} from '../../shared/paged-list/types.ts';
import { PageStatusBadge } from './page-labels.tsx';
import {
  ArchivePageDialog,
  DeletePageDialog,
  canArchivePage,
  canDeletePage,
} from './page-remove-dialogs.tsx';
import {
  LIST_TEMPLATES,
  PAGES_COUNTS_API_PATH,
  PAGES_EXPORT_API_PATH,
  PAGES_LIST_API_PATH,
  PAGES_SAVED_KEY,
  copyPagePath,
  hasFixedAddress,
  isKnownEditLevel,
  isKnownTemplate,
  pagePath,
  pageRef,
  type PageSummary,
} from './page-types.ts';

const VIEWS = ['all', 'draft', 'scheduled', 'published', 'ended', 'archived', 'default'];
const COUNT_KEYS = ['draft', 'scheduled', 'published', 'ended', 'archived', 'default'];

/**
 * The pages of the Market as a super list (page editor build, PR 3.2): a view per status with its
 * count, search by title and address, the type, template, "has a draft" and last-change filters,
 * sort, column picker, saved personal and shared filters, row selection with Export (CSV and
 * XLSX), page numbers or Previous and Next following the Market's "List paging" setting, and the
 * phone layout. The row Actions menu opens the editor and, for a page buyers can see now, the page
 * on the buyer site; it archives a landing page and deletes one that was never published (john,
 * 24 Dec 2026). Publishing and the rest live in the editor, where the draft and the versions are in
 * view.
 */
export function PagesList({
  paging,
  accountId,
  marketId,
  zone,
  csrfToken,
  canEdit,
  canCreate = false,
  canArchive = false,
  storefrontOrigin,
  heading,
}: {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  /** The IANA zone of the table's times and of the date presets (ADR-0005). */
  readonly zone: string;
  readonly canEdit: boolean;
  /** The reader may create pages: a landing page's row offers Duplicate (page editor PR 3.1). */
  readonly canCreate?: boolean;
  /** The archive key: archives a landing page, and deletes one that was never published. */
  readonly canArchive?: boolean;
  /** The buyer site's origin, for "View on site"; null when the panel does not know it. */
  readonly storefrontOrigin: string | null;
  readonly heading: React.ReactNode;
}) {
  const t = useTranslations('content.pages');
  const tl = useTranslations('content.pages.list');
  const levels = useTranslations('content.pages.level');
  const locale = useLocale();
  const router = useRouter();
  const [refreshKey, setRefreshKey] = useState(0);
  const [dialog, setDialog] = useState<{
    readonly kind: 'archive' | 'delete';
    readonly page: PageSummary & { readonly id: string };
  } | null>(null);
  const closeDialog = () => setDialog(null);
  const closeAndRefresh = () => {
    setDialog(null);
    setRefreshKey((key) => key + 1);
  };

  const templateLabel = useCallback(
    (key: string): string => {
      if (key === 'system.info') return tl('template-info');
      if (key === 'system.membership') return tl('template-membership');
      if (key.startsWith('system.')) return t('template.system');
      return isKnownTemplate(key) ? t(`template.${key}`) : key;
    },
    [t, tl],
  );

  const rowActions = useCallback(
    (row: PageSummary): readonly MenuItem[] => {
      const items: MenuItem[] = [];
      const ref = pageRef(row);
      if (ref !== null) {
        items.push({
          id: 'open',
          label: tl(canEdit && row.status !== 'archived' ? 'actions.edit' : 'actions.view'),
          onSelect: () => router.push(pagePath(ref)),
        });
      }
      if (canCreate && row.kind === 'dynamic' && row.id !== null) {
        const id = row.id;
        items.push({
          id: 'duplicate',
          label: tl('actions.duplicate'),
          onSelect: () => router.push(copyPagePath(id)),
        });
      }
      // Buyers see a system page at once and a landing page only while it is published.
      const onSite =
        row.status === 'published' || (row.kind === 'system' && row.status === 'default');
      if (storefrontOrigin !== null && onSite && hasFixedAddress(row)) {
        items.push({
          id: 'site',
          label: tl('actions.site'),
          onSelect: () =>
            window.open(`${storefrontOrigin}${row.path}`, '_blank', 'noopener,noreferrer'),
        });
      }
      if (canArchive && row.id !== null) {
        const page = { ...row, id: row.id };
        if (canArchivePage(row)) {
          items.push({
            id: 'archive',
            label: tl('actions.archive'),
            tone: 'critical',
            onSelect: () => setDialog({ kind: 'archive', page }),
          });
        }
        if (canDeletePage(row)) {
          items.push({
            id: 'delete',
            label: tl('actions.delete'),
            tone: 'critical',
            onSelect: () => setDialog({ kind: 'delete', page }),
          });
        }
      }
      return items;
    },
    [tl, canEdit, canCreate, canArchive, router, storefrontOrigin],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<PageSummary> => {
      switch (id) {
        case 'title':
          return {
            id,
            header,
            primary: true,
            cell: (row) => {
              const ref = pageRef(row);
              return (
                <span className="flex min-w-0 flex-col">
                  {ref === null ? (
                    <span className="font-semibold wrap-anywhere">
                      <bdi>{row.title}</bdi>
                    </span>
                  ) : (
                    <a
                      href={pagePath(ref)}
                      className="font-semibold wrap-anywhere text-link underline-offset-2 hover:underline"
                    >
                      <bdi>{row.title}</bdi>
                    </a>
                  )}
                  {row.kind === 'system' ? (
                    <span className="text-sm text-fg-muted">{tl('system')}</span>
                  ) : null}
                </span>
              );
            },
          };
        case 'status':
          return {
            id,
            header,
            corner: true,
            cell: (row) => (
              <span className="flex flex-wrap items-center gap-1">
                <PageStatusBadge status={row.status} />
                {row.hasDraft && row.status !== 'draft' ? (
                  <Badge tone="attention">{tl('unpublished-changes')}</Badge>
                ) : null}
              </span>
            ),
          };
        case 'address':
          return {
            id,
            header,
            cell: (row) => (
              <code className="text-xs break-all">
                <bdi>{row.path}</bdi>
              </code>
            ),
          };
        case 'template':
          return { id, header, cell: (row) => templateLabel(row.templateKey) };
        case 'editing':
          return {
            id,
            header,
            cell: (row) =>
              isKnownEditLevel(row.editLevel) ? levels(row.editLevel) : row.editLevel,
          };
        case 'published':
          return {
            id,
            header,
            cell: (row) =>
              row.publishedAt === null ? (
                <span className="text-fg-muted">{tl('never')}</span>
              ) : (
                shortInstantInZone(row.publishedAt, locale, zone)
              ),
          };
        default:
          return {
            id,
            header,
            cell: (row) =>
              row.updatedAt === null ? (
                <span className="text-fg-muted">{tl('never-changed')}</span>
              ) : (
                shortInstantInZone(row.updatedAt, locale, zone)
              ),
          };
      }
    },
    [tl, levels, templateLabel, locale, zone],
  );

  const config: PagedListConfig<PageSummary> = useMemo(
    () => ({
      ns: 'content.pages.list',
      endpoint: PAGES_LIST_API_PATH,
      exportEndpoint: PAGES_EXPORT_API_PATH,
      exportName: 'pages',
      exportKeepsSort: true,
      // A page is picked by its id, or by its key when it is a system page never changed.
      rowId: (row) => pageRef(row) ?? row.path,
      rowName: (row) => row.title,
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
          id: 'title',
          orders: [tl('sort.az.first'), tl('sort.az.second')],
          defaultDirection: 'asc',
        },
        {
          id: 'status',
          orders: [tl('sort.status.first'), tl('sort.status.second')],
          defaultDirection: 'asc',
        },
        {
          id: 'published',
          orders: [tl('sort.date.first'), tl('sort.date.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'template',
          orders: [tl('sort.az.first'), tl('sort.az.second')],
          defaultDirection: 'asc',
        },
        {
          id: 'path',
          orders: [tl('sort.az.first'), tl('sort.az.second')],
          defaultDirection: 'asc',
        },
      ],
      defaultSort: 'updated',
      fixedColumns: ['title'],
      optionalColumns: ['address', 'template', 'editing', 'published', 'updated', 'status'],
      defaultColumns: ['address', 'template', 'status', 'published'],
      columnDefs,
      rowActions,
      rowLink: {
        href: (row) => {
          const ref = pageRef(row);
          return ref === null ? row.path : pagePath(ref);
        },
        primaryHasLink: true,
      },
      icon: 'columns',
      savedKey: PAGES_SAVED_KEY,
      savedViews: true,
    }),
    [tl, columnDefs, rowActions],
  );

  const updated = useDateFilter({
    id: 'updated',
    label: tl('filter.name.updated'),
    range: { from: 'updatedFrom', to: 'updatedTo' },
    zone,
  });
  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'kind',
        label: tl('filter.name.kind'),
        options: (['system', 'dynamic'] as const).map((value) => ({
          value,
          label: tl(`kind.${value}`),
        })),
      },
      {
        id: 'template',
        label: tl('filter.name.template'),
        options: LIST_TEMPLATES.map((value) => ({ value, label: templateLabel(value) })),
      },
      {
        id: 'draft',
        label: tl('filter.name.draft'),
        options: (['yes', 'no'] as const).map((value) => ({
          value,
          label: tl(`filter.draft.${value}`),
        })),
      },
      updated.field,
    ],
    [tl, templateLabel, updated.field],
  );
  const { dateRange } = updated;

  // The tab counts follow the filters (not the tab, search or page).
  const loadCounts = useCallback(
    async (filters: Readonly<Record<string, string>>) => {
      const params = new URLSearchParams();
      for (const key of ['kind', 'template', 'draft'] as const) {
        const value = filters[key];
        if (value !== undefined) params.set(key, value);
      }
      if (filters.updated !== undefined) {
        const range = dateRange(filters.updated);
        if (range !== null) {
          params.set('updatedFrom', range.from);
          params.set('updatedTo', range.to);
        }
      }
      const text = params.toString();
      const result = await callApi<{ readonly counts: Readonly<Record<string, number>> }>(
        'GET',
        `${PAGES_COUNTS_API_PATH}${text === '' ? '' : `?${text}`}`,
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

  const Removal = dialog?.kind === 'archive' ? ArchivePageDialog : DeletePageDialog;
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
      heading={heading}
      refreshKey={refreshKey}
      dialogs={
        dialog === null ? null : (
          <Removal
            page={dialog.page}
            csrfToken={csrfToken}
            onClose={closeDialog}
            onDone={closeAndRefresh}
            onReload={closeAndRefresh}
          />
        )
      }
    />
  );
}
