'use client';

import type { MenuItem, SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { callApi } from '../../api/client.ts';
import { useSellerOptions } from '../../offer-review/filter-options.ts';
import { OpenName, Waiting } from '../../offer-review/lists.tsx';
import { shortInstantInZone } from '../../shared/format.ts';
import { PagedSuperList } from '../../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedAnswer,
  PagedFilterField,
  PagedListConfig,
} from '../../shared/paged-list/types.ts';
import { useOwnerName, useRuleWords } from '../promotion-labels.tsx';
import { ruleSentences } from '../promotion-rule.ts';
import { GOODS_FIELDS, goodsKindOf, promotionHref, type PromotionOwner } from '../types.ts';
import { ReviewReasonLabel, ReviewStatusBadge, useRejectionLabel } from './review-labels.tsx';
import {
  REVIEWS_LIST_PATH,
  REVIEWS_SAVED_KEY,
  REVIEW_REASONS,
  SELLER_TYPES,
  type ReviewRow,
} from './types.ts';

const VIEWS = ['open', 'approved', 'rejected', 'all'];
const COLUMNS = [
  'seller',
  'type',
  'discount',
  'reason',
  'status',
  'starts',
  'opened',
  'decided',
] as const;
/** What the open queue needs; the decision columns are one press away in the column picker. */
const SHOWN_AT_FIRST: readonly string[] = ['seller', 'discount', 'reason', 'starts', 'opened'];

/**
 * The seller promotions an admin reviews as a super list (marketing plan PR 0.5): tabs by
 * decision with their counts, who waits longest first, search, filters by reason, type and store,
 * sort, column picker, saved personal and shared filters, row selection with the bulk Approve,
 * export (CSV and XLSX), page numbers or Previous and Next following the Market's "List paging"
 * setting, and the phone layout. A row opens the review panel.
 */
export function PromotionReviewsList({
  paging,
  accountId,
  marketId,
  zone,
  csrfToken,
  canOpenSellers,
  onOpen,
  onBulkApprove,
  refreshKey,
  dialogs,
}: {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the table's times (ADR-0005). */
  readonly zone: string;
  readonly csrfToken: string;
  readonly canOpenSellers: boolean;
  readonly onOpen: (reviewId: string) => void;
  /** `elsewhere`: how many rows ticked on other pages are left out. */
  readonly onBulkApprove: (rows: readonly ReviewRow[], elsewhere: number) => void;
  readonly refreshKey: number;
  readonly dialogs: React.ReactNode;
}) {
  const t = useTranslations('promotions');
  const tl = useTranslations('promotions.review.list');
  const tr = useTranslations('promotions.review.reason');
  const locale = useLocale();
  const router = useRouter();
  const ownerName = useOwnerName();
  const wordsOf = useRuleWords();
  const rejectionLabel = useRejectionLabel();
  const sellers = useSellerOptions(tl('seller-unnamed'));

  const rowActions = useCallback(
    ({ review, promotion, seller }: ReviewRow): readonly MenuItem[] => [
      { id: 'review', label: tl('actions.review'), onSelect: () => onOpen(review.id) },
      {
        id: 'view',
        label: tl('actions.view'),
        onSelect: () => router.push(promotionHref(promotion.id)),
      },
      ...(canOpenSellers
        ? [
            {
              id: 'seller',
              label: tl('actions.seller'),
              onSelect: () => router.push(`/sellers/${encodeURIComponent(seller.id)}`),
            },
          ]
        : []),
    ],
    [tl, onOpen, router, canOpenSellers],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<ReviewRow> => {
      const date = (at: string | null) =>
        at === null ? '—' : shortInstantInZone(at, locale, zone, true);
      switch (id) {
        case 'promotion':
          return {
            id,
            header,
            primary: true,
            headClassName: 'min-w-44',
            cell: ({ review, promotion }) => {
              const type = t(`type.${promotion.type}`);
              const goods = goodsKindOf(promotion);
              return (
                <OpenName
                  name={promotion.name}
                  detail={
                    goods === null || goods === 'PRODUCT'
                      ? tl('row-detail', { type, count: promotion.productIds.length })
                      : tl('row-detail-goods', {
                          type,
                          goods: t(`rule.goods.${goods}`, {
                            count: promotion[GOODS_FIELDS[goods]].length,
                          }),
                        })
                  }
                  label={tl('open-named', { name: promotion.name })}
                  onOpen={() => onOpen(review.id)}
                />
              );
            },
          };
        case 'seller':
          return {
            id,
            header,
            cell: (row) => <span className="wrap-anywhere">{ownerName(row.seller)}</span>,
          };
        case 'type':
          return { id, header, cell: (row) => t(`type.${row.promotion.type}`) };
        case 'discount':
          return {
            id,
            header,
            cell: ({ promotion, seller }) => {
              const lines = ruleSentences({ ...promotion, seller }, wordsOf(promotion.currency));
              return (
                <span className="flex flex-col wrap-anywhere">
                  {lines.map((line, index) => (
                    <span key={index}>{line}</span>
                  ))}
                </span>
              );
            },
          };
        case 'reason':
          return {
            id,
            header,
            cell: ({ review, displayStatus }) => (
              <ReviewReasonLabel reason={review.reason} status={displayStatus} />
            ),
          };
        case 'status':
          return {
            id,
            header,
            cell: ({ review }) => (
              <span className="flex flex-col items-start gap-0.5">
                <ReviewStatusBadge status={review.status} />
                {review.rejection === null ? null : (
                  <span className="text-sm text-fg-muted">
                    {rejectionLabel(review.rejection.reason)}
                  </span>
                )}
              </span>
            ),
          };
        case 'starts':
          return { id, header, skeleton: 'date', cell: (row) => date(row.promotion.startsAt) };
        case 'decided':
          return { id, header, skeleton: 'date', cell: (row) => date(row.review.decidedAt) };
        default:
          return {
            id,
            header,
            skeleton: 'date',
            // A decided entry waits no more: its date only.
            cell: ({ review }) =>
              review.status === 'OPEN' ? (
                <Waiting since={review.openedAt} zone={zone} />
              ) : (
                date(review.openedAt)
              ),
          };
      }
    },
    [t, tl, locale, zone, onOpen, ownerName, wordsOf, rejectionLabel],
  );

  const config: PagedListConfig<ReviewRow> = useMemo(() => {
    const orders = (sort: string) => [tl(`sort.${sort}.first`), tl(`sort.${sort}.second`)] as const;
    return {
      ns: 'promotions.review.list',
      endpoint: REVIEWS_LIST_PATH,
      exportEndpoint: `${REVIEWS_LIST_PATH}/export`,
      exportName: 'promotion-reviews',
      exportKeepsSort: true,
      exportSelected: true,
      exportColumns: Object.fromEntries(COLUMNS.map((id) => [id, null])),
      rowId: (row) => row.review.id,
      rowName: (row) => row.promotion.name,
      tabs: VIEWS,
      tabParam: 'view',
      search: { max: 100 },
      sorts: [
        { id: 'opened', orders: orders('opened'), defaultDirection: 'asc' },
        { id: 'starts', orders: orders('starts'), defaultDirection: 'asc' },
        { id: 'decided', orders: orders('decided'), defaultDirection: 'desc' },
      ],
      defaultSort: 'opened',
      fixedColumns: ['promotion'],
      optionalColumns: COLUMNS,
      defaultColumns: SHOWN_AT_FIRST,
      // Nothing in the open queue has a decision yet.
      columnTabs: {
        status: ['approved', 'rejected', 'all'],
        decided: ['approved', 'rejected', 'all'],
      },
      columnDefs,
      rowActions,
      rowLink: { open: (row: ReviewRow) => () => onOpen(row.review.id), primaryHasLink: true },
      bulk: [{ id: 'approve', label: tl('bulk.approve'), run: onBulkApprove }],
      icon: 'package',
      savedKey: REVIEWS_SAVED_KEY,
      savedViews: true,
    };
  }, [tl, columnDefs, rowActions, onOpen, onBulkApprove]);

  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'reason',
        label: tl('filter.name.reason'),
        options: REVIEW_REASONS.map((value) => ({ value, label: tr(value) })),
      },
      {
        id: 'type',
        label: tl('filter.name.type'),
        options: SELLER_TYPES.map((value) => ({ value, label: t(`type.${value}`) })),
      },
      { id: 'seller', label: tl('filter.name.seller'), options: sellers.options },
    ],
    [t, tl, tr, sellers.options],
  );

  // The tab counts follow the filters (not the tab, search or page).
  const loadCounts = useCallback(async (filters: Readonly<Record<string, string>>) => {
    const text = new URLSearchParams(filters).toString();
    const result = await callApi<{ readonly counts: Readonly<Record<string, number>> }>(
      'GET',
      `${REVIEWS_LIST_PATH}/counts${text === '' ? '' : `?${text}`}`,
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
      refreshKey={refreshKey}
      onAnswer={(answer: PagedAnswer<ReviewRow>) => {
        const listed = (answer as { readonly sellers?: readonly PromotionOwner[] }).sellers ?? [];
        sellers.take({
          sellers: listed.map(({ id, storeName }) => ({ sellerId: id, storeName })),
        });
      }}
      dialogs={dialogs}
    />
  );
}
