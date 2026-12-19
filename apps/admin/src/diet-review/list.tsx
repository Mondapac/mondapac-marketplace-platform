'use client';

import { Badge, type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { useSellerOptions } from '../offer-review/filter-options.ts';
import { AGE_PRESETS, OpenName, SEARCH, Waiting, ageRange } from '../offer-review/lists.tsx';
import { shortInstantInZone } from '../shared/format.ts';
import {
  BulkDecideDialog,
  type BulkResult,
  type BulkRow,
} from '../shared/paged-list/bulk-decide-dialog.tsx';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedAnswer,
  PagedFilterField,
  PagedListConfig,
} from '../shared/paged-list/types.ts';
import { DietReasonChips } from './reason-chips.tsx';
import {
  API_DIET_REVIEWS,
  DIET_REVIEWS_SAVED_KEY,
  DIET_REVIEW_REASONS,
  DIET_REVIEW_VIEWS,
  dietReviewName,
  type DietReviewRow,
  type DietReviewStatus,
} from './types.ts';

const STATUS_TONE: Readonly<
  Record<DietReviewStatus, 'attention' | 'success' | 'critical' | 'neutral'>
> = {
  open: 'attention',
  approved: 'success',
  rejected: 'critical',
  superseded: 'neutral',
};

const SKIPPED: Readonly<Record<string, string>> = {
  'conflict.stale': 'stale',
  'conflict.retry': 'stale',
  'diet-review.not-open': 'not-open',
  'diet-review.not-found': 'not-found',
  'diet-review.own-submission': 'own',
};

/**
 * The Diet review queue as a super list (diet and allergen DA3) over `catalog/admin/diet-reviews`:
 * the views Open, Approved, Rejected, Replaced and All, search (product name, code or store), the
 * reason, scope, age and store filters, the opened and decided sorts, columns, saved filters
 * (registry list `admin.catalog.diet-reviews`), bulk Approve of the ticked rows (an admin with the
 * approve key) and the export. A row opens the drawer; the list carries no food value and no note.
 */
export function DietReviewList({
  paging,
  accountId,
  marketId,
  csrfToken,
  zone,
  canApprove,
  refreshKey,
  onRows,
  onCount,
  onOpen,
}: {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  readonly zone: string;
  readonly canApprove: boolean;
  readonly refreshKey: number;
  readonly onRows: (rows: readonly DietReviewRow[]) => void;
  /** The open count, whatever the filters (`totalOpen`). */
  readonly onCount: (count: number) => void;
  readonly onOpen: (row: DietReviewRow) => void;
}) {
  const t = useTranslations('diet-review.list');
  const tb = useTranslations('diet-review.list.bulk');
  const tr = useTranslations('diet-review.reason');
  const locale = useLocale();
  const [bulk, setBulk] = useState<readonly BulkRow[] | null>(null);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [refresh, setRefresh] = useState(0);

  const rowActions = useCallback(
    (row: DietReviewRow): readonly MenuItem[] => [
      { id: 'open', label: t('actions.open'), onSelect: () => onOpen(row) },
      {
        id: 'product',
        label: t('actions.product'),
        onSelect: () =>
          window.location.assign(`/catalog/products/${encodeURIComponent(row.productId)}/edit`),
      },
      ...(row.sellerId === null
        ? []
        : [
            {
              id: 'seller',
              label: t('actions.seller'),
              onSelect: () =>
                window.location.assign(`/sellers/${encodeURIComponent(row.sellerId!)}`),
            } satisfies MenuItem,
          ]),
    ],
    [t, onOpen],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<DietReviewRow> => {
      switch (id) {
        case 'product':
          return {
            id,
            header,
            primary: true,
            cell: (row) => (
              <OpenName
                name={dietReviewName(row)}
                detail={row.productCode ?? ''}
                label={t('open-named', { name: dietReviewName(row) })}
                onOpen={() => onOpen(row)}
              />
            ),
          };
        case 'seller':
          return {
            id,
            header,
            cell: (row) => (
              <span className="wrap-anywhere">
                {row.sellerId === null ? t('platform') : (row.storeName ?? t('seller-unnamed'))}
              </span>
            ),
          };
        case 'reasons':
          return {
            id,
            header,
            corner: true,
            cell: (row) => <DietReasonChips reasons={row.reasons} />,
          };
        case 'status':
          return {
            id,
            header,
            cell: (row) => (
              <span className="flex flex-col items-start gap-0.5">
                <Badge tone={STATUS_TONE[row.status] ?? 'neutral'}>
                  {t.has(`status.${row.status}`) ? t(`status.${row.status}`) : row.status}
                </Badge>
                {row.decidedAt === null ? null : (
                  <span className="text-sm text-fg-muted">
                    {shortInstantInZone(row.decidedAt, locale, zone, true)}
                  </span>
                )}
              </span>
            ),
          };
        case 'decided':
          return {
            id,
            header,
            skeleton: 'date',
            cell: (row) =>
              row.decidedAt === null ? '-' : shortInstantInZone(row.decidedAt, locale, zone, true),
          };
        default:
          return {
            id,
            header,
            skeleton: 'date',
            cell: (row) => <Waiting since={row.openedAt} zone={zone} />,
          };
      }
    },
    [t, onOpen, zone, locale],
  );

  const config: PagedListConfig<DietReviewRow> = useMemo(
    () => ({
      ns: 'diet-review.list',
      endpoint: API_DIET_REVIEWS,
      exportEndpoint: `${API_DIET_REVIEWS}/export`,
      exportName: 'diet-reviews',
      exportKeepsSort: true,
      rowId: (row) => row.id,
      rowName: (row) => dietReviewName(row),
      tabs: DIET_REVIEW_VIEWS,
      tabParams: (tab: string) => ({ status: tab }),
      search: SEARCH,
      sorts: [
        {
          id: 'opened',
          orders: [t('sort.opened.first'), t('sort.opened.second')] as [string, string],
          defaultDirection: 'asc' as const,
        },
        {
          id: 'decided',
          orders: [t('sort.decided.first'), t('sort.decided.second')] as [string, string],
          defaultDirection: 'desc' as const,
        },
      ],
      defaultSort: 'opened',
      fixedColumns: ['product'],
      optionalColumns: ['seller', 'reasons', 'status', 'opened', 'decided'],
      defaultColumns: ['seller', 'reasons', 'status', 'opened'],
      columnDefs,
      rowActions,
      rowLink: { open: (row) => () => onOpen(row), primaryHasLink: true },
      ...(canApprove
        ? {
            bulk: [
              {
                id: 'approve',
                label: tb('approve-menu'),
                run: (rows: readonly DietReviewRow[]) => {
                  setNames(new Map(rows.map((row) => [row.id, dietReviewName(row)])));
                  setBulk(rows.map((row) => ({ id: row.id, version: row.version })));
                },
              },
            ],
          }
        : {}),
      icon: 'package' as const,
      savedKey: DIET_REVIEWS_SAVED_KEY,
    }),
    [t, tb, columnDefs, rowActions, canApprove, onOpen],
  );

  const sellers = useSellerOptions(t('seller-unnamed'));
  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'reasons',
        label: t('filter.name.reasons'),
        options: DIET_REVIEW_REASONS.map((code) => ({ value: code, label: tr(code) })),
      },
      {
        id: 'scope',
        label: t('filter.name.scope'),
        options: (['seller', 'platform'] as const).map((value) => ({
          value,
          label: t(`filter.scope.${value}`),
        })),
      },
      {
        id: 'age',
        label: t('filter.name.age'),
        range: { from: 'openedFrom', to: 'openedTo' },
        options: AGE_PRESETS.map((value) => ({ value, label: t(`filter.age.${value}`) })),
      },
      ...(sellers.options.length === 0
        ? []
        : [{ id: 'sellerId', label: t('filter.name.sellerId'), options: sellers.options }]),
    ],
    [t, tr, sellers.options],
  );

  return (
    <PagedSuperList
      config={config}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      fields={fields}
      dateRange={ageRange}
      csrfToken={csrfToken}
      refreshKey={refresh + refreshKey}
      onAnswer={(answer: PagedAnswer<DietReviewRow>) => {
        onRows(answer.items);
        sellers.take(answer);
        const open = (answer as unknown as { totalOpen?: number }).totalOpen;
        if (typeof open === 'number') onCount(open);
      }}
      dialogs={
        bulk === null ? null : (
          <BulkDecideDialog
            endpoint={`${API_DIET_REVIEWS}/bulk-approve`}
            action="approve"
            sendAction={false}
            rows={bulk}
            title={tb('title', { count: bulk.length })}
            body={tb('body', { count: bulk.length })}
            confirm={tb('confirm', { count: bulk.length })}
            confirmVariant="primary"
            describeSkipped={(entry: BulkResult) => {
              const name = entry.name ?? names.get(entry.id) ?? entry.id;
              const why = entry.reason === undefined ? undefined : SKIPPED[entry.reason];
              return tb(`skipped.${why ?? 'other'}`, { name });
            }}
            doneTitle={(counts) => tb('done-title', { done: counts.done, skipped: counts.skipped })}
            csrfToken={csrfToken}
            onClose={() => setBulk(null)}
            onFinished={() => setRefresh((value) => value + 1)}
          />
        )
      }
    />
  );
}
