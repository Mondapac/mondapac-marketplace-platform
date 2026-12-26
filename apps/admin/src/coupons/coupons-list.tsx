'use client';

import type { MenuItem, SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { callApi } from '../api/client.ts';
import { promotionHref } from '../promotions/types.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
} from '../shared/paged-list/types.ts';
import { formatMinor } from '../wallet/money.ts';
import {
  CouponStatusBadges,
  useCouponDetail,
  useKindText,
  useRewardText,
  useUsesText,
} from './coupon-words.tsx';
import {
  COUPONS_LIST_PATH,
  COUPONS_SAVED_KEY,
  COUPON_KINDS,
  COUPON_SOURCES,
  COUPON_STATUSES,
  canCancel,
  type CouponCounts,
  type CouponRow,
  type CouponTarget,
} from './types.ts';

export type CouponDialog =
  | { readonly kind: 'cancel'; readonly coupon: CouponTarget }
  | {
      readonly kind: 'bulk-cancel';
      readonly coupons: readonly CouponTarget[];
      readonly leftOut: number;
      /** Ticked on other pages of the list. */
      readonly elsewhere: number;
    };

/** A cell with nothing to say. */
const NONE = '—';
const VIEWS = ['all', 'active', 'used-up', 'expired'];
const COLUMNS = ['status', 'kind', 'who', 'uses', 'cost', 'ends', 'created'] as const;
const HIDDEN_AT_FIRST: ReadonlySet<string> = new Set(['created']);

/**
 * The platform's coupons as a super list (marketing plan PR 1.4): public codes, sets of generated
 * codes, group codes and the coupons of one customer, with a tab per state and its count, search,
 * filters with chips, sort, column picker, saved personal and shared filters, row selection with the
 * bulk Cancel, export (CSV and XLSX), page numbers or Previous and Next following the Market's "List
 * paging" setting, and the phone layout. A viewer sees no cost and no commands. With `customer` the
 * whole list, its counts and its file are that customer's coupons.
 */
export function CouponsList({
  paging,
  accountId,
  marketId,
  zone,
  csrfToken,
  manager,
  canOpenCustomers,
  customer,
  groupNames,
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
  readonly canOpenCustomers: boolean;
  /** One customer's account id; null for the whole Market. */
  readonly customer: string | null;
  /** Null while they are read, or for an admin who may not. */
  readonly groupNames: ReadonlyMap<string, string> | null;
  readonly onOpen: (dialog: CouponDialog) => void;
  readonly onCounts: (counts: CouponCounts) => void;
  readonly refreshKey: number;
  readonly dialogs: React.ReactNode;
}) {
  const t = useTranslations('coupons');
  const tl = useTranslations('coupons.list');
  const locale = useLocale();
  const router = useRouter();
  const rewardText = useRewardText();
  const kindText = useKindText();
  const usesText = useUsesText();

  const detailOf = useCouponDetail(zone);
  const targetOf = useCallback(
    (row: CouponRow): CouponTarget => ({
      id: row.id,
      name: row.name,
      detail: detailOf({ ...row, source: row.personal?.source ?? 'GIFT', givenAt: row.createdAt }),
    }),
    [detailOf],
  );
  const rowActions = useCallback(
    (row: CouponRow): readonly MenuItem[] => {
      const items: MenuItem[] = [];
      const owner = row.personal?.customerAccountId ?? null;
      if (manager) {
        items.push({
          id: 'promotion',
          label: tl('actions.promotion'),
          onSelect: () => router.push(promotionHref(row.promotionId)),
        });
      }
      if (owner !== null && canOpenCustomers) {
        items.push({
          id: 'customer',
          label: tl('actions.customer'),
          onSelect: () => router.push(`/customers/${encodeURIComponent(owner)}`),
        });
      }
      if (manager && canCancel(row)) {
        items.push({
          id: 'cancel',
          label: tl('actions.cancel'),
          onSelect: () => onOpen({ kind: 'cancel', coupon: targetOf(row) }),
        });
      }
      return items;
    },
    [tl, manager, canOpenCustomers, router, onOpen, targetOf],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<CouponRow> => {
      const when = (instant: string) => shortInstantInZone(instant, locale, zone, true);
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
                    href={promotionHref(row.promotionId)}
                    className="font-semibold wrap-anywhere text-link underline-offset-2 hover:underline"
                  >
                    <bdi>{row.name}</bdi>
                  </a>
                ) : (
                  <span className="font-semibold wrap-anywhere">
                    <bdi>{row.name}</bdi>
                  </span>
                )}
                <span className="text-sm wrap-anywhere text-fg-muted">
                  {row.code === null ? null : (
                    <>
                      <bdi>{row.code}</bdi> ·{' '}
                    </>
                  )}
                  {rewardText(row.reward, row.currency)}
                </span>
              </span>
            ),
          };
        case 'kind':
          return { id, header, headClassName: 'min-w-36', cell: kindText };
        case 'who':
          return {
            id,
            header,
            cell: ({ groupId, personal, codes }) => {
              if (personal !== null) {
                const owner = personal.customerAccountId;
                return owner === null || !canOpenCustomers ? (
                  t('who.customer')
                ) : (
                  <a
                    className="text-link underline"
                    href={`/customers/${encodeURIComponent(owner)}`}
                  >
                    {t('who.customer')}
                  </a>
                );
              }
              if (groupId !== null) {
                const name = groupNames?.get(groupId);
                return (
                  <span className="wrap-anywhere">
                    {name === undefined ? t('who.group') : t('who.group-named', { name })}
                  </span>
                );
              }
              return t(codes === null ? 'who.anyone' : 'who.holders');
            },
          };
        case 'status':
          return {
            id,
            header,
            corner: true,
            cell: (row) => <CouponStatusBadges status={row.status} testMode={row.testMode} />,
          };
        case 'uses':
          return { id, header, numeric: true, cell: (row) => usesText(row.uses, row.maxUses) };
        case 'cost':
          return {
            id,
            header,
            numeric: true,
            cell: (row) =>
              row.costMinor === null ? NONE : formatMinor(row.costMinor, row.currency, locale),
          };
        case 'ends':
          return {
            id,
            header,
            cell: (row) => (row.endsAt === null ? t('no-end') : when(row.endsAt)),
          };
        default:
          return { id, header, cell: (row) => when(row.createdAt) };
      }
    },
    [t, locale, zone, manager, canOpenCustomers, groupNames, rewardText, kindText, usesText],
  );

  const config: PagedListConfig<CouponRow> = useMemo(() => {
    const columns = COLUMNS.filter((id) => manager || id !== 'cost');
    return {
      ns: 'coupons.list',
      endpoint: COUPONS_LIST_PATH,
      exportEndpoint: `${COUPONS_LIST_PATH}/export`,
      exportName: 'coupons',
      exportKeepsSort: true,
      exportSelected: true,
      exportColumns: Object.fromEntries(columns.map((id) => [id, null])),
      rowId: (row) => row.id,
      rowName: (row) => row.name,
      tabs: VIEWS,
      tabParam: 'view',
      ...(customer === null ? {} : { tabParams: () => ({ customer }) }),
      search: { max: 100 },
      sorts: [
        {
          id: 'created',
          orders: [tl('sort.date.first'), tl('sort.date.second')],
          defaultDirection: 'desc',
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
            rowLink: {
              href: (row: CouponRow) => promotionHref(row.promotionId),
              primaryHasLink: true,
            },
            bulk: [
              {
                id: 'cancel',
                label: tl('bulk.cancel'),
                run: (rows: readonly CouponRow[], elsewhere: number) => {
                  const coupons = rows.filter(canCancel).map(targetOf);
                  const leftOut = rows.length - coupons.length;
                  onOpen({ kind: 'bulk-cancel', coupons, leftOut, elsewhere });
                },
              },
            ],
          }
        : {}),
      icon: 'package',
      savedKey: COUPONS_SAVED_KEY,
      savedViews: true,
    };
  }, [tl, columnDefs, rowActions, manager, customer, onOpen, targetOf]);

  const fields: readonly PagedFilterField[] = useMemo(() => {
    const field = (id: string, values: readonly string[], words: string): PagedFilterField => ({
      id,
      label: tl(`filter.name.${id}`),
      options: values.map((value) => ({ value, label: t(`${words}.${value}`) })),
    });
    return [
      field('kind', COUPON_KINDS, 'kind'),
      field('source', COUPON_SOURCES, 'source'),
      field('status', COUPON_STATUSES, 'status'),
      field('mode', ['real', 'test'], 'mode'),
    ];
  }, [t, tl]);

  // The tab counts follow the filters (not the tab, search or page).
  const loadCounts = useCallback(
    async (filters: Readonly<Record<string, string>>) => {
      const text = new URLSearchParams({
        ...filters,
        ...(customer === null ? {} : { customer }),
      }).toString();
      const result = await callApi<CouponCounts>(
        'GET',
        `${COUPONS_LIST_PATH}/counts${text === '' ? '' : `?${text}`}`,
      );
      if (!result.ok) return null;
      onCounts(result.body);
      return result.body.counts;
    },
    [customer, onCounts],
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
