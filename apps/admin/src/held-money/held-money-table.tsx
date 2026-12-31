'use client';

import {
  Badge,
  SuperTable,
  type BadgeTone,
  type MenuItem,
  type RowSelectionState,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { PayoutMoney } from '../payouts/types.ts';
import { OrderLink, ShortIdCell, TimeCell } from '../sales/cells.tsx';
import { shortId } from '../shared/short-id.ts';
import { formatMinor } from '../wallet/money.ts';
import type { OptionalColumn } from './held-money-columns.ts';
import { ACCOUNT_STATES, REASONS, type HeldRow, type Reason } from './held-money-types.ts';

const TONE: Readonly<Record<Reason, BadgeTone>> = {
  'account-not-ready': 'critical',
  'zone-missing': 'critical',
  'below-minimum': 'neutral',
  'payouts-paused': 'attention',
  'account-under-review': 'critical',
  'second-factor-required': 'attention',
  'business-id-recheck': 'attention',
  'cooling-off': 'attention',
  dispute: 'critical',
  'refund-pending': 'neutral',
  'admin-review': 'attention',
  'bank-change': 'attention',
  'seller-suspended': 'critical',
};

export const reasonOf = (row: Pick<HeldRow, 'reason'>): Reason | null =>
  REASONS.find((reason) => reason === row.reason) ?? null;

const sellerHref = (id: string) => `/sellers/${encodeURIComponent(id)}`;

/** What the reader can open; a link they cannot follow is left as text. */
export interface HeldAccess {
  readonly sellers: boolean;
  readonly accounts: boolean;
  readonly disputes: boolean;
}

/** What to do about one row: a link to the place it is solved, or that nobody has to do anything. */
function NextStep({
  row,
  zone,
  access,
  canRemind,
}: {
  readonly row: HeldRow;
  readonly zone: string;
  readonly access: HeldAccess;
  readonly canRemind: boolean;
}) {
  const t = useTranslations('held-money.next');
  const locale = useLocale();
  const link = (href: string, label: string, allowed: boolean): ReactNode =>
    allowed ? (
      <a className="text-link underline" href={href}>
        {label}
      </a>
    ) : (
      label
    );
  const openSeller = () => link(sellerHref(row.sellerId), t('open-seller'), access.sellers);
  const review = () => t(row.actions.includes('release') ? 'review' : 'waits-release');
  const waiting = (): ReactNode => {
    const until = row.account?.coolingOffUntil ?? null;
    if (until === null) return t('ends-itself');
    return (
      <>
        {t('ends')} <TimeCell at={until} zone={zone} />
      </>
    );
  };
  const open = link(
    `/payout-accounts/${encodeURIComponent(row.sellerId)}`,
    t('open-account'),
    access.accounts,
  );
  switch (reasonOf(row)) {
    case 'account-under-review':
      return (
        <>
          {t('under-review')} {open}
        </>
      );
    case 'account-not-ready': {
      const state = ACCOUNT_STATES.find((value) => value === row.account?.state);
      switch (state) {
        case undefined:
          return open;
        case 'cooling-off':
          return waiting();
        case 'ready':
          return t('ready-now');
        case 'rejected':
          return (
            <>
              {t('rejected')} {open}
            </>
          );
        case 'remindable':
          return t(canRemind ? 'remindable' : 'seller-finishes');
        default:
          return t(state);
      }
    }
    case 'below-minimum': {
      const { minimum, amount } = row;
      if (minimum === null) return t('below-minimum-unknown');
      if (BigInt(amount.amountMinor) >= BigInt(minimum.amountMinor)) return t('ready-now');
      return t('below-minimum', {
        minimum: formatMinor(minimum.amountMinor, minimum.currency, locale),
      });
    }
    case 'business-id-recheck':
      return (
        <>
          {t('business-id')} {openSeller()}
        </>
      );
    case 'second-factor-required':
      return t('second-factor');
    case 'cooling-off':
      return waiting();
    case 'dispute':
      return row.disputeId === null
        ? t('ends-itself')
        : link(
            `/disputes/${encodeURIComponent(row.disputeId)}`,
            t('open-dispute'),
            access.disputes,
          );
    case 'refund-pending':
      return row.order === null
        ? t('ends-itself')
        : link(`/orders/${encodeURIComponent(row.order.orderId)}`, t('open-order'), true);
    case 'admin-review':
      return review();
    case 'bank-change':
      return row.origin === 'admin' ? review() : t('ends-itself');
    case 'seller-suspended':
      return (
        <>
          {openSeller()}
          {row.actions.includes('release') ? ` ${t('or-release')}` : null}
        </>
      );
    case 'zone-missing':
    case 'payouts-paused':
    case null:
      return openSeller();
  }
}

/**
 * The held money of one page (`SuperTable`): a box to select the row, the seller, why, the amount,
 * since when and what to do, then the optional columns the admin chose, and the row Actions menu
 * last. From 1024 px a table; below it each row is a card (the seller as its title, why in its
 * corner). Times are in the admin's own zone.
 */
export function HeldMoneyTable({
  rows,
  columns,
  zone,
  selection,
  empty,
  skeletonRows,
  actions,
  access,
  canRemind,
}: {
  readonly rows: readonly HeldRow[];
  readonly columns: readonly OptionalColumn[];
  readonly zone: string;
  readonly selection: RowSelectionState;
  readonly empty?: ReactNode;
  readonly skeletonRows?: number;
  readonly actions: (row: HeldRow) => readonly MenuItem[];
  readonly access: HeldAccess;
  readonly canRemind: boolean;
}) {
  const t = useTranslations('held-money');
  const locale = useLocale();
  const money = (value: PayoutMoney) => formatMinor(value.amountMinor, value.currency, locale);
  const store = (row: HeldRow) =>
    row.storeName?.trim() || t('unnamed', { id: shortId(row.sellerId) });

  const optional = (column: OptionalColumn, row: HeldRow): ReactNode => {
    switch (column) {
      case 'order':
        if (row.order !== null) {
          return <OrderLink orderId={row.order.orderId} reference={row.order.reference} short />;
        }
        return row.sellerOrderId === null ? (
          <span className="text-fg-muted">{t('scope.seller')}</span>
        ) : (
          <ShortIdCell id={row.sellerOrderId} />
        );
      case 'scope':
        return t(row.sellerOrderId === null ? 'scope.seller' : 'scope.order');
      case 'placed-by':
        return t(row.origin === 'admin' ? 'placed-by.admin' : 'placed-by.system');
      case 'seller-id':
        return <ShortIdCell id={row.sellerId} />;
    }
  };

  const defs: SuperColumn<HeldRow>[] = [
    {
      id: 'seller',
      header: t('col.seller'),
      primary: true,
      headClassName: 'min-w-40',
      cell: (row) =>
        access.sellers ? (
          <a
            className="font-medium wrap-anywhere text-link underline"
            href={sellerHref(row.sellerId)}
            title={row.sellerId}
          >
            {store(row)}
          </a>
        ) : (
          <span className="font-medium wrap-anywhere" title={row.sellerId}>
            {store(row)}
          </span>
        ),
    },
    {
      id: 'why',
      header: t('col.why'),
      corner: true,
      cell: (row) => {
        const reason = reasonOf(row);
        return (
          <Badge tone={reason === null ? 'neutral' : TONE[reason]}>
            {t(reason === null ? 'why.unknown' : `why.${reason}`)}
          </Badge>
        );
      },
    },
    {
      id: 'amount',
      header: t('col.amount'),
      numeric: true,
      cell: (row) => (
        <span className="flex flex-col">
          <span className="font-medium tabular-nums">{money(row.amount)}</span>
          {row.alsoStopped ? (
            <span className="text-sm text-fg-muted">
              {t(BigInt(row.amount.amountMinor) === 0n ? 'counted-elsewhere' : 'also-stopped')}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'since',
      header: t('col.since'),
      skeleton: 'date',
      cell: (row) => <TimeCell at={row.since} zone={zone} />,
    },
    {
      id: 'next',
      header: t('col.next'),
      headClassName: 'min-w-48',
      cell: (row) => <NextStep row={row} zone={zone} access={access} canRemind={canRemind} />,
    },
    ...columns.map((column): SuperColumn<HeldRow> => ({
      id: column,
      header: t(`col.${column}`),
      cell: (row) => optional(column, row),
    })),
  ];

  return (
    <SuperTable<HeldRow>
      caption={t('title')}
      rows={rows}
      rowId={(row) => row.key}
      rowName={(row) => {
        const reason = reasonOf(row);
        return t('row-name', {
          store: store(row),
          why: t(reason === null ? 'why.unknown' : `why.${reason}`),
        });
      }}
      columns={defs}
      selection={{
        state: selection,
        labels: {
          page: t('select.page'),
          pageShort: t('select.page-short'),
          row: (name) => t('select.row', { name }),
        },
      }}
      actions={{
        header: t('col.actions'),
        label: (name) => t('actions.for', { name }),
        items: actions,
      }}
      empty={empty}
      {...(skeletonRows === undefined ? {} : { skeletonRows })}
      minWidthClass={defs.length > 6 ? 'lg:min-w-360' : 'lg:min-w-300'}
    />
  );
}
