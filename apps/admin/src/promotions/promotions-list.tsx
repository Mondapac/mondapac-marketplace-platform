'use client';

import type { MenuItem, SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo } from 'react';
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
import { canDuplicate, canEdit } from './form/promotion-form.ts';
import { BudgetBar, PromotionStatusBadges, useOwnerName } from './promotion-labels.tsx';
import {
  FUNDINGS,
  PROMOTIONS_LIST_PATH,
  PROMOTIONS_SAVED_KEY,
  PROMOTION_STATUSES,
  PROMOTION_TYPES,
  canChangeBudget,
  canPause,
  canResume,
  isPointsReward,
  isReferralReward,
  duplicatePromotionHref,
  editPromotionHref,
  promotionHref,
  targetOfRow,
  type BudgetTarget,
  type PromotionCounts,
  type PromotionRow,
  type PromotionTarget,
} from './types.ts';

export type PromotionDialog =
  | { readonly kind: 'pause' | 'resume'; readonly promotion: PromotionTarget }
  | { readonly kind: 'review'; readonly reviewId: string }
  | { readonly kind: 'budget'; readonly promotion: BudgetTarget }
  | {
      readonly kind: 'bulk-pause';
      readonly promotions: readonly PromotionTarget[];
      /** Ticked on other pages of the list, so not in `promotions`. */
      readonly elsewhere: number;
    };

/** A cell with nothing to say. */
const NONE = '—';
const VIEWS = ['all', 'active', 'scheduled', 'paused', 'needs-review', 'ended'];
/** What only a manager sees: the money and the review queue (the API refuses them to a viewer). */
const MANAGER_COLUMNS: ReadonlySet<string> = new Set(['funding', 'budget']);
const COLUMNS = [
  // Right after the name: a phone card then shows it under its title, not between two rows.
  'status',
  'type',
  'created-by',
  'funding',
  'runs',
  'uses',
  'budget',
  'created',
] as const;
const HIDDEN_AT_FIRST: ReadonlySet<string> = new Set(['created']);

/**
 * The promotions of the Market as a super list (marketing plan PR 0.3): a tab per state with its
 * count, search by name or code, filters with chips, sort, column picker, saved personal and
 * shared filters, row selection with the bulk Pause, export (CSV and XLSX), page numbers or
 * Previous and Next following the Market's "List paging" setting, and the phone layout. A viewer
 * sees no money, no review tab and no commands. Review… opens the review panel of a seller's
 * promotion that waits for a decision (PR 0.5).
 */
export function PromotionsList({
  paging,
  accountId,
  marketId,
  zone,
  csrfToken,
  manager,
  canOpenSellers,
  onOpen,
  onCounts,
  refreshKey,
  dialogs,
}: {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the table's times (ADR-0005). */
  readonly zone: string;
  readonly csrfToken: string;
  /** Holds `promotions.promotion.manage`. */
  readonly manager: boolean;
  readonly canOpenSellers: boolean;
  readonly onOpen: (dialog: PromotionDialog) => void;
  /** The counts just read: the page shows the budget warning and the test-mode note. */
  readonly onCounts: (counts: PromotionCounts) => void;
  readonly refreshKey: number;
  readonly dialogs: React.ReactNode;
}) {
  const t = useTranslations('promotions');
  const tl = useTranslations('promotions.list');
  const locale = useLocale();
  const router = useRouter();
  const ownerName = useOwnerName();

  const rowActions = useCallback(
    (row: PromotionRow): readonly MenuItem[] => {
      const items: MenuItem[] = [];
      const { seller, money, openReviewId } = row;
      if (manager) {
        items.push({
          id: 'view',
          label: tl('actions.view'),
          onSelect: () => router.push(promotionHref(row.id)),
        });
        if (openReviewId !== null) {
          items.push({
            id: 'review',
            label: tl('actions.review'),
            onSelect: () => onOpen({ kind: 'review', reviewId: openReviewId }),
          });
        }
        const pointsReward = money !== null && isPointsReward(row.type, money.budgetMinor);
        if (canEdit(row) && !pointsReward) {
          items.push({
            id: 'edit',
            label: tl('actions.edit'),
            onSelect: () => router.push(editPromotionHref(row.id)),
          });
        }
        if (canDuplicate(row) && !pointsReward) {
          items.push({
            id: 'duplicate',
            label: tl('actions.duplicate'),
            onSelect: () => router.push(duplicatePromotionHref(row.id)),
          });
        }
        const reward = money !== null && isReferralReward(row.type, money.budgetMinor);
        if (canPause(row.status) && !reward) {
          items.push({
            id: 'pause',
            label: tl('actions.pause'),
            onSelect: () => onOpen({ kind: 'pause', promotion: targetOfRow(row) }),
          });
        }
        // A referral reward is only ever turned on on its own page.
        if (canResume(row.status) && row.type !== 'REFERRAL') {
          items.push({
            id: 'resume',
            label: tl('actions.resume'),
            onSelect: () => onOpen({ kind: 'resume', promotion: targetOfRow(row) }),
          });
        }
        if (money !== null && !reward && canChangeBudget(row.status, seller)) {
          items.push({
            id: 'budget',
            label: tl('actions.budget'),
            onSelect: () =>
              onOpen({
                kind: 'budget',
                promotion: {
                  ...money,
                  id: row.id,
                  name: row.name,
                  shared: money.funding === 'CO_FUNDED',
                },
              }),
          });
        }
      }
      if (seller !== null && canOpenSellers) {
        items.push({
          id: 'seller',
          label: tl('actions.seller'),
          onSelect: () => router.push(`/sellers/${encodeURIComponent(seller.id)}`),
        });
      }
      return items;
    },
    [tl, manager, canOpenSellers, router, onOpen],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<PromotionRow> => {
      switch (id) {
        case 'name':
          return {
            id,
            header,
            primary: true,
            headClassName: 'min-w-44',
            cell: (row) => (
              <span className="flex min-w-0 flex-col">
                {manager ? (
                  <a
                    href={promotionHref(row.id)}
                    className="font-semibold wrap-anywhere text-link underline-offset-2 hover:underline"
                  >
                    <bdi>{row.name}</bdi>
                  </a>
                ) : (
                  <span className="font-semibold wrap-anywhere">
                    <bdi>{row.name}</bdi>
                  </span>
                )}
                {row.code === null ? null : (
                  <span className="text-sm wrap-anywhere text-fg-muted">
                    <bdi>{row.code}</bdi>
                  </span>
                )}
              </span>
            ),
          };
        case 'type':
          return { id, header, cell: (row) => t(`type.${row.type}`) };
        case 'created-by':
          return {
            id,
            header,
            cell: (row) => <span className="wrap-anywhere">{ownerName(row.seller)}</span>,
          };
        case 'funding':
          return {
            id,
            header,
            cell: (row) => (row.money === null ? NONE : t(`funding.${row.money.funding}`)),
          };
        case 'status':
          return {
            id,
            header,
            corner: true,
            cell: (row) => (
              <PromotionStatusBadges
                status={row.status}
                pausedBy={row.pausedBy}
                testMode={row.testMode}
              />
            ),
          };
        case 'runs':
          return {
            id,
            header,
            headClassName: 'min-w-40',
            cell: (row) =>
              row.endsAt === null
                ? t('runs.open', { from: shortInstantInZone(row.startsAt, locale, zone, true) })
                : t('runs.window', {
                    from: shortInstantInZone(row.startsAt, locale, zone, true),
                    to: shortInstantInZone(row.endsAt, locale, zone, true),
                  }),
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
            cell: ({ money, name }) =>
              money === null || money.budgetMinor === null || money.budgetUse === null ? (
                money === null || money.spentMinor === '0' ? (
                  NONE
                ) : (
                  t('budget.no-limit', {
                    spent: formatMinor(money.spentMinor, money.currency, locale),
                  })
                )
              ) : (
                <BudgetBar
                  name={name}
                  currency={money.currency}
                  budgetMinor={money.budgetMinor}
                  spentMinor={money.spentMinor}
                  use={money.budgetUse}
                />
              ),
          };
        default:
          return {
            id,
            header,
            cell: (row) => shortInstantInZone(row.createdAt, locale, zone, true),
          };
      }
    },
    [t, locale, zone, manager, ownerName],
  );

  const config: PagedListConfig<PromotionRow> = useMemo(() => {
    const columns = COLUMNS.filter((id) => manager || !MANAGER_COLUMNS.has(id));
    const dates = [tl('sort.date.first'), tl('sort.date.second')] as const;
    return {
      ns: 'promotions.list',
      endpoint: PROMOTIONS_LIST_PATH,
      exportEndpoint: `${PROMOTIONS_LIST_PATH}/export`,
      exportName: 'promotions',
      exportKeepsSort: true,
      exportSelected: true,
      exportColumns: Object.fromEntries(columns.map((id) => [id, null])),
      rowId: (row) => row.id,
      rowName: (row) => row.name,
      tabs: VIEWS.filter((view) => manager || view !== 'needs-review'),
      tabParam: 'view',
      search: { max: 100 },
      sorts: [
        { id: 'created', orders: dates, defaultDirection: 'desc' },
        {
          id: 'name',
          orders: [tl('sort.az.first'), tl('sort.az.second')],
          defaultDirection: 'asc',
        },
        { id: 'starts', orders: dates, defaultDirection: 'desc' },
        {
          id: 'ends',
          orders: [tl('sort.ends.first'), tl('sort.ends.second')],
          defaultDirection: 'asc',
        },
        {
          id: 'uses',
          orders: [tl('sort.uses.first'), tl('sort.uses.second')],
          defaultDirection: 'desc',
        },
      ],
      defaultSort: 'created',
      fixedColumns: ['name'],
      optionalColumns: columns,
      defaultColumns: columns.filter((id) => !HIDDEN_AT_FIRST.has(id)),
      columnDefs,
      rowActions,
      hideEmptyActions: true,
      ...(manager
        ? {
            rowLink: { href: (row: PromotionRow) => promotionHref(row.id), primaryHasLink: true },
            quickFilters: [{ field: 'budget', value: 'warning' }],
            bulk: [
              {
                id: 'pause',
                label: tl('bulk.pause'),
                run: (rows: readonly PromotionRow[], elsewhere: number) =>
                  onOpen({ kind: 'bulk-pause', promotions: rows.map(targetOfRow), elsewhere }),
              },
            ],
          }
        : {}),
      icon: 'package',
      savedKey: PROMOTIONS_SAVED_KEY,
      savedViews: true,
    };
  }, [tl, columnDefs, rowActions, manager, onOpen]);

  const fields: readonly PagedFilterField[] = useMemo(() => {
    const all: PagedFilterField[] = [
      {
        id: 'type',
        label: tl('filter.name.type'),
        options: PROMOTION_TYPES.map((value) => ({ value, label: t(`type.${value}`) })),
      },
      {
        id: 'owner',
        label: tl('filter.name.owner'),
        options: [
          { value: 'PLATFORM', label: t('platform') },
          { value: 'SELLER', label: tl('filter.sellers') },
        ],
      },
      {
        id: 'status',
        label: tl('filter.name.status'),
        // A viewer reads a spent budget as Active, so that value is a manager's.
        options: PROMOTION_STATUSES.filter((value) => manager || value !== 'BUDGET_USED_UP').map(
          (value) => ({ value, label: t(`status.${value}`) }),
        ),
      },
    ];
    if (!manager) return all;
    return [
      ...all,
      {
        id: 'funding',
        label: tl('filter.name.funding'),
        options: FUNDINGS.map((value) => ({ value, label: t(`funding.${value}`) })),
      },
      {
        id: 'budget',
        label: tl('filter.name.budget'),
        options: [{ value: 'warning', label: tl('filter.budget-warning') }],
      },
    ];
  }, [t, tl, manager]);

  // The tab counts follow the filters (not the tab, search or page).
  const loadCounts = useCallback(
    async (filters: Readonly<Record<string, string>>) => {
      const text = new URLSearchParams(filters).toString();
      const result = await callApi<PromotionCounts>(
        'GET',
        `${PROMOTIONS_LIST_PATH}/counts${text === '' ? '' : `?${text}`}`,
      );
      if (!result.ok) return null;
      onCounts(result.body);
      return result.body.counts;
    },
    [onCounts],
  );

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
      dialogs={dialogs}
    />
  );
}
