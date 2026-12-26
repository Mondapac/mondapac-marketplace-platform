'use client';

import type { MenuItem, SuperColumn } from '@mondapac/ui';
import { toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { callApi } from '../api/client.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { numberFormat } from '../shared/intl.ts';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
} from '../shared/paged-list/types.ts';
import { formatMinor } from '../wallet/money.ts';
import { CampaignConfirmDialog, type CampaignStep } from './campaign-dialogs.tsx';
import { CampaignBudget, CampaignStateBadge, occasionText } from './campaign-labels.tsx';
import {
  CAMPAIGNS_LIST_PATH,
  CAMPAIGNS_SAVED_KEY,
  GOALS,
  KINDS,
  campaignHref,
  canEditCampaign,
  duplicateCampaignHref,
  editCampaignHref,
  type CampaignRow,
  type Occasion,
} from './types.ts';

/** A cell with nothing to say. */
const NONE = '—';
const VIEWS = ['all', 'draft', 'scheduled', 'running', 'ended'];
const COLUMNS = [
  // Right after the name: a phone card then shows it under its title.
  'status',
  'goal',
  'kind',
  'occasion',
  'runs',
  'budget',
  'spent',
  'offers',
  'created',
] as const;
/** Budget used shows the amounts already; Spent is there for the file and for sorting by eye. */
const HIDDEN_AT_FIRST: ReadonlySet<string> = new Set(['kind', 'spent', 'created']);

/**
 * The campaigns of the Market as a super list (marketing plan PR 4.1): a tab per state with its
 * count, search by name, filters with chips, sort, column picker, saved personal and shared
 * filters, row selection, export (CSV and XLSX), page numbers or Previous and Next following the
 * Market's "List paging" setting, and the phone layout. A viewer only opens campaigns.
 */
export function CampaignsView({
  manager,
  occasions,
  csrfToken,
  paging,
  accountId,
  marketId,
  zone,
}: {
  /** Holds `marketing.campaign.manage`. */
  readonly manager: boolean;
  /** The Market's templates, for the filter. */
  readonly occasions: readonly Pick<Occasion, 'key' | 'name'>[];
  readonly csrfToken: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the table's times (ADR-0005). */
  readonly zone: string;
}) {
  const t = useTranslations('campaigns');
  const tl = useTranslations('campaigns.list');
  const locale = useLocale();
  const router = useRouter();
  const [open, setOpen] = useState<{
    readonly step: CampaignStep;
    readonly campaign: CampaignRow;
  } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const reload = () => setRefresh((value) => value + 1);

  const rowActions = useCallback(
    (row: CampaignRow): readonly MenuItem[] => {
      const go = (id: string, href: string): MenuItem => ({
        id,
        label: tl(`actions.${id}`),
        onSelect: () => router.push(href),
      });
      const ask = (step: CampaignStep): MenuItem => ({
        id: step,
        label: tl(`actions.${step}`),
        onSelect: () => setOpen({ step, campaign: row }),
      });
      const items = [go('view', campaignHref(row.id))];
      if (!manager) return items;
      if (canEditCampaign(row.state)) items.push(go('edit', editCampaignHref(row.id)));
      items.push(go('duplicate', duplicateCampaignHref(row.id)));
      if (row.state === 'DRAFT') items.push(ask('schedule'), ask('delete'));
      if (row.state === 'SCHEDULED') items.push(ask('unschedule'));
      if (row.state === 'RUNNING') items.push(ask('end'));
      return items;
    },
    [tl, manager, router],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<CampaignRow> => {
      switch (id) {
        case 'name':
          return {
            id,
            header,
            primary: true,
            headClassName: 'min-w-44',
            cell: (row) => (
              <a
                href={campaignHref(row.id)}
                className="font-semibold wrap-anywhere text-link underline-offset-2 hover:underline"
              >
                <bdi>{row.name}</bdi>
              </a>
            ),
          };
        case 'status':
          return {
            id,
            header,
            corner: true,
            cell: (row) => <CampaignStateBadge state={row.state} />,
          };
        case 'goal':
          return { id, header, cell: (row) => t(`goal.${row.goal}`) };
        case 'kind':
          return { id, header, cell: (row) => t(`kind.${row.kind}`) };
        case 'occasion':
          return { id, header, cell: (row) => occasionText(row) ?? NONE };
        case 'runs':
          return {
            id,
            header,
            headClassName: 'min-w-40',
            cell: (row) =>
              t('runs', {
                from: shortInstantInZone(row.startsAt, locale, zone, true),
                to: shortInstantInZone(row.endsAt, locale, zone, true),
              }),
          };
        case 'budget':
          return {
            id,
            header,
            headClassName: 'min-w-44',
            cell: (row) => <CampaignBudget campaign={row} />,
          };
        case 'spent':
          return {
            id,
            header,
            numeric: true,
            cell: (row) => formatMinor(row.spentMinor, row.currency, locale),
          };
        case 'offers':
          return {
            id,
            header,
            numeric: true,
            cell: (row) => numberFormat(locale, {}).format(row.promotionCount),
          };
        default:
          return {
            id,
            header,
            cell: (row) => shortInstantInZone(row.createdAt, locale, zone, true),
          };
      }
    },
    [t, locale, zone],
  );

  const config: PagedListConfig<CampaignRow> = useMemo(() => {
    const orders = (key: string) => [tl(`sort.${key}.first`), tl(`sort.${key}.second`)] as const;
    return {
      ns: 'campaigns.list',
      endpoint: CAMPAIGNS_LIST_PATH,
      exportEndpoint: `${CAMPAIGNS_LIST_PATH}/export`,
      exportName: 'campaigns',
      exportKeepsSort: true,
      exportSelected: true,
      exportColumns: Object.fromEntries(COLUMNS.map((id) => [id, null])),
      rowId: (row) => row.id,
      rowName: (row) => row.name,
      tabs: VIEWS,
      tabParam: 'view',
      search: { max: 100 },
      sorts: [
        { id: 'starts', orders: orders('date'), defaultDirection: 'desc' },
        { id: 'ends', orders: orders('ends'), defaultDirection: 'asc' },
        { id: 'name', orders: orders('az'), defaultDirection: 'asc' },
        { id: 'budget', orders: orders('budget'), defaultDirection: 'desc' },
        { id: 'created', orders: orders('date'), defaultDirection: 'desc' },
      ],
      defaultSort: 'starts',
      fixedColumns: ['name'],
      optionalColumns: COLUMNS,
      defaultColumns: COLUMNS.filter((id) => !HIDDEN_AT_FIRST.has(id)),
      columnDefs,
      rowActions,
      rowLink: { href: (row) => campaignHref(row.id), primaryHasLink: true },
      icon: 'package',
      savedKey: CAMPAIGNS_SAVED_KEY,
      savedViews: true,
    };
  }, [tl, columnDefs, rowActions]);

  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'goal',
        label: tl('filter.name.goal'),
        options: GOALS.map((value) => ({ value, label: t(`goal.${value}`) })),
      },
      {
        id: 'kind',
        label: tl('filter.name.kind'),
        options: KINDS.map((value) => ({ value, label: t(`kind.${value}`) })),
      },
      {
        id: 'occasion',
        label: tl('filter.name.occasion'),
        options: occasions.map(({ key, name }) => ({ value: key, label: name })),
      },
    ],
    [t, tl, occasions],
  );

  // The tab counts follow the filters (not the tab, search or page).
  const loadCounts = useCallback(async (filters: Readonly<Record<string, string>>) => {
    const text = new URLSearchParams(filters).toString();
    const result = await callApi<{ readonly counts: Readonly<Record<string, number>> }>(
      'GET',
      `${CAMPAIGNS_LIST_PATH}/counts${text === '' ? '' : `?${text}`}`,
    );
    return result.ok ? result.body.counts : null;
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
      refreshKey={refresh}
      dialogs={
        open === null ? null : (
          <CampaignConfirmDialog
            step={open.step}
            campaign={open.campaign}
            csrfToken={csrfToken}
            onClose={() => setOpen(null)}
            onStale={reload}
            onDone={() => {
              setOpen(null);
              toast.success(t(`done.${open.step}`, { name: open.campaign.name }));
              reload();
            }}
          />
        )
      }
    />
  );
}
