'use client';

import { SuperTable, type MenuItem, type RowSelectionState, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { EmptyWord, StoreCell, TimeCell } from '../../sales/cells.tsx';
import { formatMinor } from '../../wallet/money.ts';
import { StatusBadge } from '../status-badge.tsx';
import type { DifferenceRow } from '../types.ts';
import { useDifferenceText } from '../use-difference-text.ts';
import type { OptionalColumn } from './differences-columns.ts';

/**
 * The differences of one page, from one column definition (`SuperTable`): a box to select the row,
 * what differs and about what, its status, the check, the amount and when it was found, then the
 * optional columns the admin chose, and the row Actions menu last. From 1024 px a table; below it
 * each difference is a card. No button stands in a row: Open and Close are in the Actions menu.
 */
export function DifferencesTable({
  rows,
  columns,
  zone,
  selection,
  empty,
  skeletonRows,
  actions,
}: {
  readonly rows: readonly DifferenceRow[];
  readonly columns: readonly OptionalColumn[];
  readonly zone: string;
  readonly selection: RowSelectionState;
  readonly empty?: ReactNode;
  readonly skeletonRows?: number;
  readonly actions: (row: DifferenceRow) => readonly MenuItem[];
}) {
  const t = useTranslations('money-checks');
  const tl = useTranslations('money-checks.list');
  const text = useDifferenceText();
  const locale = useLocale();
  const href = (row: DifferenceRow) => `/money-checks/${encodeURIComponent(row.differenceId)}`;

  const optional = (column: OptionalColumn, row: DifferenceRow): ReactNode => {
    switch (column) {
      case 'seller':
        return row.seller === null ? (
          <EmptyWord>{t('no-seller')}</EmptyWord>
        ) : (
          <StoreCell storeName={row.seller.storeName} sellerId={row.seller.sellerId} />
        );
      case 'stripe-object':
        return row.providerRef === null ? (
          <EmptyWord>{t('no-stripe-object')}</EmptyWord>
        ) : (
          <span className="[overflow-wrap:anywhere]">{row.providerRef}</span>
        );
      case 'last-found':
        return <TimeCell at={row.lastFoundAt} zone={zone} />;
      case 'close-reason':
        return row.closeReason === null ? (
          <EmptyWord>{t('not-closed')}</EmptyWord>
        ) : (
          text.reason(row.closeReason)
        );
    }
  };

  const defs: SuperColumn<DifferenceRow>[] = [
    {
      id: 'what',
      header: tl('col.what'),
      primary: true,
      headClassName: 'min-w-56',
      cell: (row) => (
        <span className="flex min-w-0 flex-col">
          <a className="font-medium text-link underline" href={href(row)}>
            {text.kind(row.kind)}
          </a>
          <span
            className="text-sm font-normal text-fg-muted [overflow-wrap:anywhere]"
            title={row.subjectRef}
          >
            {text.subject(row)}
          </span>
        </span>
      ),
    },
    {
      id: 'status',
      header: tl('col.status'),
      corner: true,
      cell: (row) => <StatusBadge status={row.status} />,
    },
    {
      id: 'check',
      header: tl('col.check'),
      cell: (row) => <span className="whitespace-nowrap">{text.check(row.check)}</span>,
    },
    {
      id: 'amount',
      header: tl('col.amount'),
      numeric: true,
      cell: (row) =>
        row.amount === null ? (
          <EmptyWord>{t('no-amount')}</EmptyWord>
        ) : (
          <span className="font-medium tabular-nums">
            {formatMinor(row.amount.amountMinor, row.amount.currency, locale)}
          </span>
        ),
    },
    {
      id: 'found',
      header: tl('col.found'),
      skeleton: 'date',
      cell: (row) => <TimeCell at={row.foundAt} zone={zone} />,
    },
    ...columns.map((column): SuperColumn<DifferenceRow> => ({
      id: column,
      header: tl(`col.${column}`),
      cell: (row) => optional(column, row),
    })),
  ];

  return (
    <SuperTable<DifferenceRow>
      caption={t('differences')}
      rows={rows}
      rowId={(row) => row.differenceId}
      rowName={(row) => tl('row-name', { kind: text.kind(row.kind), subject: text.subject(row) })}
      columns={defs}
      rowLink={{ href, primaryHasLink: true }}
      selection={{
        state: selection,
        labels: {
          page: tl('select.page'),
          pageShort: tl('select.page-short'),
          row: (name) => tl('select.row', { name }),
        },
      }}
      actions={{
        header: tl('col.actions'),
        label: (name) => tl('actions.for', { name }),
        items: actions,
      }}
      empty={empty}
      {...(skeletonRows === undefined ? {} : { skeletonRows })}
      minWidthClass={defs.length > 7 ? 'lg:min-w-360' : 'lg:min-w-280'}
    />
  );
}
