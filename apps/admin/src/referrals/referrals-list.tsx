'use client';

import type { MenuItem, SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { callApi } from '../api/client.ts';
import { OpenName, Waiting } from '../offer-review/lists.tsx';
import { orderHref } from '../orders/order-href.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { listText } from '../shared/intl.ts';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
} from '../shared/paged-list/types.ts';
import { shortId } from '../shared/short-id.ts';
import { formatMinor } from '../wallet/money.ts';
import { ReferralStatusBadge } from './referral-words.tsx';
import {
  HOLD_REASONS,
  REFERRALS_PATH,
  REFERRALS_SAVED_KEY,
  REJECT_REASONS,
  type ReferralCounts,
  type ReferralRow,
} from './types.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALL_VIEWS = ['all', 'waiting', 'return-period', 'rewarded', 'refused', 'expired'];
/** The queue is a page tab of its own. */
const REVIEW = 'review';
/** The words of the two lists. */
const QUEUE = { ns: 'buyer-referral.queue' } as const;
const LIST = { ns: 'buyer-referral.list' } as const;
const COLUMNS = ['status', 'people', 'reasons', 'order', 'cost', 'joined', 'decided'] as const;

/**
 * The buyer referrals of the Market as a super list (marketing plan PR 3.3), or only the ones that
 * wait for a person (`queue`), who waits longest first: tabs with their counts, search by id,
 * filters with chips, sort, column picker, saved personal and shared filters, row selection with
 * the bulk "Compare again", export (CSV and XLSX), page numbers or Previous and Next following the
 * Market's "List paging" setting, and the phone layout. A row opens the referral beside the list.
 */
export function ReferralsList({
  queue,
  currency,
  paging,
  accountId,
  marketId,
  zone,
  csrfToken,
  decider,
  canOpenCustomers,
  canOpenOrders,
  customer,
  onOpen,
  onCompare,
  refreshKey,
}: {
  readonly queue: boolean;
  readonly currency: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the table's times (ADR-0005). */
  readonly zone: string;
  readonly csrfToken: string;
  readonly decider: boolean;
  readonly canOpenCustomers: boolean;
  readonly canOpenOrders: boolean;
  /** One customer's account id, on either side; null for the whole Market. */
  readonly customer: string | null;
  readonly onOpen: (row: ReferralRow) => void;
  readonly onCompare: (rows: readonly ReferralRow[]) => void;
  readonly refreshKey: number;
}) {
  const t = useTranslations('buyer-referral');
  // messages: by caller
  const tl = useTranslations((queue ? QUEUE : LIST).ns);
  const locale = useLocale();
  const router = useRouter();
  // A new config reads the list again, so the command must not be a part of it.
  const compare = useRef(onCompare);
  useEffect(() => {
    compare.current = onCompare;
  });

  const rowActions = useCallback(
    (row: ReferralRow): readonly MenuItem[] => {
      const go = (id: string, href: string): MenuItem => ({
        id,
        label: t(`actions.${id}`),
        onSelect: () => router.push(href),
      });
      const { people, orderId } = row;
      return [
        {
          id: 'open',
          label: t(decider && row.status === 'HELD' ? 'actions.review' : 'actions.open'),
          onSelect: () => onOpen(row),
        },
        ...(people !== null && canOpenCustomers
          ? [
              go('referrer', `/customers/${encodeURIComponent(people.referrerAccountId)}`),
              go('referee', `/customers/${encodeURIComponent(people.refereeAccountId)}`),
            ]
          : []),
        ...(orderId !== null && canOpenOrders ? [go('order', orderHref(orderId))] : []),
      ];
    },
    [t, router, onOpen, decider, canOpenCustomers, canOpenOrders],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<ReferralRow> => {
      const date = (at: string | null) =>
        at === null ? '—' : shortInstantInZone(at, locale, zone, true);
      const link = (href: string, text: string) => (
        <a className="text-link underline" href={href}>
          {text}
        </a>
      );
      switch (id) {
        case 'referral':
          return {
            id,
            header,
            primary: true,
            headClassName: 'min-w-36',
            cell: (row) => (
              <OpenName
                name={t('row-name', { id: shortId(row.id) })}
                detail={
                  row.terms === null
                    ? t('row-old')
                    : t(row.terms.testMode ? 'row-version-test' : 'row-version', {
                        version: row.terms.version,
                      })
                }
                label={t('open-named', { id: shortId(row.id) })}
                onOpen={() => onOpen(row)}
              />
            ),
          };
        case 'status':
          return { id, header, corner: true, cell: (row) => <ReferralStatusBadge row={row} /> };
        case 'people':
          return {
            id,
            header,
            cell: ({ people }) =>
              people === null ? (
                '—'
              ) : (
                <span className="flex flex-col items-start">
                  {(['referrer', 'referee'] as const).map((side) => {
                    const account =
                      side === 'referrer' ? people.referrerAccountId : people.refereeAccountId;
                    const words = t(`person.${side}`, { id: shortId(account) });
                    return (
                      <span key={side}>
                        {canOpenCustomers
                          ? link(`/customers/${encodeURIComponent(account)}`, words)
                          : words}
                      </span>
                    );
                  })}
                </span>
              ),
          };
        case 'reasons':
          return {
            id,
            header,
            headClassName: 'min-w-44',
            cell: (row) => {
              const lines =
                row.status === 'REJECTED' && row.rejectReason !== null
                  ? [t(`rejected.${row.rejectReason}`)]
                  : row.holdReasons.map((one) => t(`finding.${one}`));
              const last =
                row.status === 'HELD' && row.lastCheck !== null
                  ? t('last-check', {
                      found:
                        row.lastCheck.findings.length === 0
                          ? 'none'
                          : listText(
                              row.lastCheck.findings.map((one) => t(`finding.${one}`)),
                              locale,
                            ),
                    })
                  : null;
              return lines.length === 0 ? (
                '—'
              ) : (
                <span className="flex flex-col">
                  {lines.map((line) => (
                    <span key={line}>{line}</span>
                  ))}
                  {last === null ? null : <span className="text-sm text-fg-muted">{last}</span>}
                </span>
              );
            },
          };
        case 'order':
          return {
            id,
            header,
            cell: ({ orderId }) =>
              orderId === null
                ? '—'
                : canOpenOrders
                  ? link(orderHref(orderId), t('order', { id: shortId(orderId) }))
                  : t('order', { id: shortId(orderId) }),
          };
        case 'cost':
          return {
            id,
            header,
            numeric: true,
            cell: ({ costMinor }) =>
              costMinor === null ? '—' : formatMinor(costMinor, currency, locale),
          };
        case 'decided':
          return { id, header, skeleton: 'date', cell: (row) => date(row.decidedAt) };
        case 'held':
          return {
            id,
            header,
            skeleton: 'date',
            cell: ({ heldAt }) => (heldAt === null ? '—' : <Waiting since={heldAt} zone={zone} />),
          };
        default:
          return { id, header, skeleton: 'date', cell: (row) => date(row.joinedAt) };
      }
    },
    [t, locale, zone, onOpen, currency, canOpenCustomers, canOpenOrders],
  );

  const config: PagedListConfig<ReferralRow> = useMemo(() => {
    const orders = (sort: string) => [t(`sort.${sort}.first`), t(`sort.${sort}.second`)] as const;
    const columns = COLUMNS.filter((id) => canOpenCustomers || id !== 'people');
    const shown: readonly string[] = queue
      ? ['held', ...columns.filter((id) => !['cost', 'decided', 'joined'].includes(id))]
      : columns.filter((id) => id !== 'decided');
    return {
      ...(queue ? QUEUE : LIST),
      endpoint: REFERRALS_PATH,
      exportEndpoint: `${REFERRALS_PATH}/export`,
      exportName: 'referrals',
      exportKeepsSort: true,
      exportSelected: true,
      exportColumns: Object.fromEntries(columns.map((id) => [id, null])),
      rowId: (row) => row.id,
      rowName: (row) => t('row-name', { id: shortId(row.id) }),
      tabs: queue ? [REVIEW] : ALL_VIEWS,
      tabParams: (tab) => ({ view: tab, ...(customer === null ? {} : { customer }) }),
      search: { max: 100, accepts: (text) => UUID.test(text) },
      sorts: [
        { id: 'created', orders: orders('created'), defaultDirection: 'desc' },
        { id: 'held', orders: orders('held'), defaultDirection: 'asc' },
      ],
      defaultSort: queue ? 'held' : 'created',
      fixedColumns: ['referral'],
      optionalColumns: queue ? ['held', ...columns.filter((id) => id !== 'decided')] : columns,
      defaultColumns: shown,
      columnDefs,
      rowActions,
      rowLink: { open: (row: ReferralRow) => () => onOpen(row), primaryHasLink: true },
      ...(decider && queue
        ? {
            bulk: [
              {
                id: 'compare',
                label: t('compare.bulk'),
                run: (rows: readonly ReferralRow[]) => compare.current(rows),
              },
            ],
          }
        : {}),
      icon: 'search',
      savedKey: REFERRALS_SAVED_KEY,
      savedViews: true,
      savedFits: (_filters, { view }) => (view === REVIEW) === queue,
    };
  }, [t, queue, customer, columnDefs, rowActions, onOpen, decider, canOpenCustomers]);

  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'reason',
        label: tl('filter.name.reason'),
        options: HOLD_REASONS.map((value) => ({ value, label: t(`finding.${value}`) })),
      },
      ...(queue
        ? []
        : [
            {
              id: 'refusal',
              label: tl('filter.name.refusal'),
              options: REJECT_REASONS.map((value) => ({ value, label: t(`rejected.${value}`) })),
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
        ...(customer === null ? {} : { customer }),
      }).toString();
      const result = await callApi<{ readonly counts: ReferralCounts }>(
        'GET',
        `${REFERRALS_PATH}/counts${text === '' ? '' : `?${text}`}`,
      );
      return result.ok ? result.body.counts : null;
    },
    [customer],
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
      dialogs={null}
    />
  );
}
