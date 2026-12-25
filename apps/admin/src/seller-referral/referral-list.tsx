'use client';

import { Banner, type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { callApi } from '../api/client.ts';
import { OpenName, Waiting } from '../offer-review/lists.tsx';
import { shortInstantInZone } from '../shared/format.ts';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
} from '../shared/paged-list/types.ts';
import { shortId } from '../shared/short-id.ts';
import { formatMinor } from '../wallet/money.ts';
import {
  CLOSED_FOR,
  HELD_FOR,
  SELLER_REFERRALS_SAVED_KEY,
  SELLER_REFERRAL_HREF,
  SELLER_REFERRAL_LIST_PATH,
  type SellerReferralCounts,
  type SellerReferralRow,
} from './types.ts';
import { SellerReferralBadge, rewardWordOf } from './words.tsx';

const ALL_VIEWS = ['all', 'waiting', 'running', 'reached', 'expired', 'rejected'];
/** The queue is a page tab of its own. */
const REVIEW = 'review';
/** The words of the two lists. */
const QUEUE = { ns: 'seller-referral.queue' } as const;
const LIST = { ns: 'seller-referral.list' } as const;
const COLUMNS = [
  'invited-by',
  'status',
  'reasons',
  'sales',
  'reward',
  'joined',
  'ends',
  'reached',
  'decided',
] as const;
const QUEUE_COLUMNS = ['reached', 'invited-by', 'reasons', 'sales'];

/**
 * The shop referrals of the Market as a super list (marketing plan PR 3.7), or only the ones that
 * wait for a person (`queue`), the longest wait first. A row opens the referral beside the list.
 */
export function SellerReferralList({
  queue,
  paging,
  accountId,
  marketId,
  zone,
  csrfToken,
  manager,
  canOpenSellers,
  shop,
  onOpen,
  refreshKey,
}: {
  readonly queue: boolean;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the table's times (ADR-0005). */
  readonly zone: string;
  readonly csrfToken: string;
  readonly manager: boolean;
  readonly canOpenSellers: boolean;
  /** One shop's id, on either side; null for the whole Market. */
  readonly shop: string | null;
  readonly onOpen: (row: SellerReferralRow) => void;
  readonly refreshKey: number;
}) {
  const t = useTranslations('seller-referral');
  // messages: by caller
  const tl = useTranslations((queue ? QUEUE : LIST).ns);
  const locale = useLocale();
  const router = useRouter();
  /** The searched name fits more shops than one search reads. */
  const [capped, setCapped] = useState(false);

  const nameOf = useCallback(
    (row: SellerReferralRow) => row.shopName ?? t('shop-unnamed', { id: shortId(row.sellerId) }),
    [t],
  );
  const rowActions = useCallback(
    (row: SellerReferralRow): readonly MenuItem[] => {
      const go = (id: string, href: string): MenuItem => ({
        id,
        label: t(`actions.${id}`),
        onSelect: () => router.push(href),
      });
      return [
        {
          id: 'open',
          label: t(manager && row.status === 'HELD' ? 'actions.review' : 'actions.open'),
          onSelect: () => onOpen(row),
        },
        ...(canOpenSellers
          ? [
              go('shop', `/sellers/${encodeURIComponent(row.sellerId)}`),
              go('referrer', `/sellers/${encodeURIComponent(row.referringSellerId)}`),
            ]
          : []),
        {
          id: 'of-referrer',
          label: t('actions.of-referrer'),
          // A new page: the list keeps its search and filters behind the Back button.
          onSelect: () =>
            window.location.assign(
              `${SELLER_REFERRAL_HREF}?tab=referrals&shop=${encodeURIComponent(row.referringSellerId)}`,
            ),
        },
      ];
    },
    [t, router, onOpen, manager, canOpenSellers],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<SellerReferralRow> => {
      const date = (at: string | null) =>
        at === null ? '—' : shortInstantInZone(at, locale, zone, true);
      switch (id) {
        case 'shop':
          return {
            id,
            header,
            primary: true,
            headClassName: 'min-w-40',
            cell: (row) => (
              <OpenName
                name={nameOf(row)}
                detail={t('row-version', { version: row.terms.version })}
                label={t('open-named', { name: nameOf(row) })}
                onOpen={() => onOpen(row)}
              />
            ),
          };
        case 'status':
          return {
            id,
            header,
            corner: true,
            cell: ({ status }) => <SellerReferralBadge status={status} />,
          };
        case 'invited-by':
          return {
            id,
            header,
            cell: ({ referringSellerId, referringShopName }) => {
              const words =
                referringShopName ?? t('shop-unnamed', { id: shortId(referringSellerId) });
              return canOpenSellers ? (
                <a
                  className="text-link underline wrap-anywhere"
                  href={`/sellers/${encodeURIComponent(referringSellerId)}`}
                >
                  {words}
                </a>
              ) : (
                <span className="wrap-anywhere">{words}</span>
              );
            },
          };
        case 'reasons':
          return {
            id,
            header,
            headClassName: 'min-w-44',
            cell: ({ status, rejectReason, holdReasons }) => {
              const lines =
                status === 'REJECTED' && rejectReason !== null
                  ? [t(`closed-for.${rejectReason}`)]
                  : holdReasons.map((one) => t(`held-for.${one}`));
              return lines.length === 0 ? (
                '—'
              ) : (
                <span className="flex flex-col">
                  {lines.map((line) => (
                    <span key={line}>{line}</span>
                  ))}
                </span>
              );
            },
          };
        case 'sales':
          return {
            id,
            header,
            numeric: true,
            cell: ({ status, countedMinor, terms }) =>
              status === 'JOINED' ? (
                '—'
              ) : (
                <span className="flex flex-col">
                  <span>{formatMinor(countedMinor, terms.currency, locale)}</span>
                  <span className="text-sm whitespace-nowrap text-fg-muted">
                    {t('of-goal', { goal: formatMinor(terms.goalMinor, terms.currency, locale) })}
                  </span>
                </span>
              ),
          };
        case 'reward':
          return { id, header, cell: (row) => t(`reward-state.${rewardWordOf(row)}`) };
        case 'ends':
          return { id, header, skeleton: 'date', cell: (row) => date(row.goalEndsAt) };
        case 'reached':
          return {
            id,
            header,
            skeleton: 'date',
            cell: ({ goalReachedAt }) =>
              queue && goalReachedAt !== null ? (
                <Waiting since={goalReachedAt} zone={zone} />
              ) : (
                date(goalReachedAt)
              ),
          };
        case 'decided':
          return { id, header, skeleton: 'date', cell: (row) => date(row.decidedAt) };
        default:
          return { id, header, skeleton: 'date', cell: (row) => date(row.joinedAt) };
      }
    },
    [t, locale, zone, queue, onOpen, nameOf, canOpenSellers],
  );

  const config: PagedListConfig<SellerReferralRow> = useMemo(() => {
    const orders = (sort: string) => [t(`sort.${sort}.first`), t(`sort.${sort}.second`)] as const;
    return {
      ...(queue ? QUEUE : LIST),
      endpoint: SELLER_REFERRAL_LIST_PATH,
      exportEndpoint: `${SELLER_REFERRAL_LIST_PATH}/export`,
      exportName: 'seller-referrals',
      exportKeepsSort: true,
      exportSelected: true,
      exportColumns: Object.fromEntries(COLUMNS.map((id) => [id, null])),
      rowId: (row) => row.id,
      rowName: nameOf,
      tabs: queue ? [REVIEW] : ALL_VIEWS,
      // Previous and Next has no sort of its own, and the queue starts with the longest wait there too.
      tabParams: (tab) => ({
        view: tab,
        ...(queue ? { sort: 'reached', direction: 'asc' } : {}),
        ...(shop === null ? {} : { shop }),
      }),
      search: { max: 80, accepts: (text) => text.trim().length >= 2 },
      sorts: [
        { id: 'joined', orders: orders('joined'), defaultDirection: 'desc' },
        { id: 'ends', orders: orders('ends'), defaultDirection: 'asc' },
        { id: 'reached', orders: orders('reached'), defaultDirection: 'asc' },
      ],
      defaultSort: queue ? 'reached' : 'joined',
      fixedColumns: ['shop'],
      optionalColumns: queue ? COLUMNS.filter((id) => id !== 'decided') : COLUMNS,
      defaultColumns: queue
        ? QUEUE_COLUMNS
        : COLUMNS.filter((id) => id !== 'reached' && id !== 'decided'),
      columnDefs,
      rowActions,
      rowLink: { open: (row: SellerReferralRow) => () => onOpen(row), primaryHasLink: true },
      icon: 'search',
      savedKey: SELLER_REFERRALS_SAVED_KEY,
      savedViews: true,
      savedFits: (_filters, { view }) => (view === REVIEW) === queue,
    };
  }, [t, queue, shop, nameOf, columnDefs, rowActions, onOpen]);

  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'reason',
        label: tl('filter.name.reason'),
        options: HELD_FOR.map((value) => ({ value, label: t(`held-for.${value}`) })),
      },
      ...(queue
        ? []
        : [
            {
              id: 'refusal',
              label: tl('filter.name.refusal'),
              options: CLOSED_FOR.map((value) => ({ value, label: t(`closed-for.${value}`) })),
            },
          ]),
    ],
    [t, tl, queue],
  );

  // The tab counts follow the filters (not the tab, search or page).
  const loadCounts = useCallback(
    async (filters: Readonly<Record<string, string>>) => {
      const text = new URLSearchParams({
        ...filters,
        ...(shop === null ? {} : { shop }),
      }).toString();
      const result = await callApi<{ readonly counts: SellerReferralCounts }>(
        'GET',
        `${SELLER_REFERRAL_LIST_PATH}/counts${text === '' ? '' : `?${text}`}`,
      );
      return result.ok ? result.body.counts : null;
    },
    [shop],
  );

  return (
    <>
      {capped ? <Banner tone="attention">{t('search-capped')}</Banner> : null}
      <PagedSuperList
        config={config}
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        fields={fields}
        loadCounts={loadCounts}
        csrfToken={csrfToken}
        refreshKey={refreshKey}
        onAnswer={(answer) =>
          setCapped((answer as { readonly searchCapped?: boolean }).searchCapped === true)
        }
        dialogs={null}
      />
    </>
  );
}
