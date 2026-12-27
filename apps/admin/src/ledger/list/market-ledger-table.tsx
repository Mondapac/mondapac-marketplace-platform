'use client';

import {
  Badge,
  SuperTable,
  type MenuItem,
  type RowSelectionState,
  type SuperColumn,
} from '@mondapac/ui';
import { ltr } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { OptionalColumn } from '../../commission/ledger/ledger-columns.ts';
import { KIND_TONE, OptionalLedgerCell } from '../../commission/ledger/ledger-table.tsx';
import { LEDGER_KINDS } from '../../commission/types.ts';
import { TimeCell } from '../../sales/cells.tsx';
import { OrderName } from '../../sales/order-name.tsx';
import { shortId } from '../../shared/short-id.ts';
import { formatMinor } from '../../shipping/money.ts';
import type { MarketLedgerRow } from './market-ledger-types.ts';

/**
 * The ledger rows of one page, of any seller: a box to select the row, the kind, the amount (a
 * debit with a minus), the seller, the order and when it was recorded, then the optional columns
 * the admin chose and the row Actions menu. A kind this version does not know shows its own name
 * and an amount without a sign. From 1024 px a table; below it each row is a card.
 */
export function MarketLedgerTable({
  rows,
  columns,
  zone,
  canSeeOrders,
  canSeeSellers,
  selection,
  empty,
  skeletonRows,
  actions,
}: {
  readonly rows: readonly MarketLedgerRow[];
  readonly columns: readonly OptionalColumn[];
  readonly zone: string;
  /** Without the key the order or the seller is plain text, never a link that is refused. */
  readonly canSeeOrders: boolean;
  readonly canSeeSellers: boolean;
  readonly selection: RowSelectionState;
  readonly empty?: ReactNode;
  readonly skeletonRows?: number;
  readonly actions: (row: MarketLedgerRow) => readonly MenuItem[];
}) {
  const t = useTranslations('ledger');
  const tl = useTranslations('commission.ledger.list');
  const tk = useTranslations('commission.ledger.kind');
  const locale = useLocale();
  const knownKind = (row: MarketLedgerRow) => LEDGER_KINDS.find((kind) => kind === row.kind);

  const kindOf = (row: MarketLedgerRow): ReactNode => {
    const kind = knownKind(row);
    return kind === undefined ? (
      <Badge tone="neutral">
        {/* The kind is a name of any length: it breaks instead of running out of its cell. */}
        <span className="whitespace-normal wrap-anywhere">
          {t('kind-unknown', { kind: row.kind })}
        </span>
      </Badge>
    ) : (
      <Badge tone={KIND_TONE[kind]}>{tk(kind)}</Badge>
    );
  };
  const amountOf = (row: MarketLedgerRow): ReactNode => (
    <>
      <span className="font-medium tabular-nums">
        {ltr(
          `${row.direction === 'debit' ? '−' : ''}${formatMinor(row.amount, row.currency, locale)}`,
          locale,
        )}
      </span>
      {row.direction === null ? (
        <span className="block text-sm text-fg-muted lg:whitespace-nowrap">
          {t('direction-unknown')}
        </span>
      ) : null}
    </>
  );
  const sellerOf = (row: MarketLedgerRow): ReactNode => {
    const name = <bdi>{row.storeName?.trim() || t('unnamed', { id: shortId(row.sellerId) })}</bdi>;
    return canSeeSellers ? (
      <a
        className="wrap-anywhere font-medium text-link underline"
        href={`/sellers/${encodeURIComponent(row.sellerId)}`}
        title={row.sellerId}
      >
        {name}
      </a>
    ) : (
      <span className="wrap-anywhere" title={row.sellerId}>
        {name}
      </span>
    );
  };
  const orderOf = (row: MarketLedgerRow, id: string, reference: string | null): ReactNode => (
    <OrderName
      id={id}
      reference={reference}
      fallback={t('order-ref', { id: shortId(id) })}
      href={canSeeOrders ? `/orders/${encodeURIComponent(row.orderId)}` : undefined}
    />
  );

  const defs: SuperColumn<MarketLedgerRow>[] = [
    { id: 'kind', header: tl('col.kind'), primary: true, cell: kindOf },
    {
      id: 'amount',
      header: tl('col.amount'),
      numeric: true,
      skeleton: 'number',
      cell: amountOf,
    },
    { id: 'seller', header: t('col.seller'), headClassName: 'min-w-40', cell: sellerOf },
    {
      id: 'order',
      header: tl('col.order'),
      cell: (row) => orderOf(row, row.orderId, row.orderReference),
    },
    {
      id: 'recorded',
      header: tl('col.recorded'),
      skeleton: 'date',
      cell: (row) => <TimeCell at={row.recordedAt} zone={zone} />,
    },
    ...columns.map((column): SuperColumn<MarketLedgerRow> => ({
      id: column,
      header: tl(`col.${column}`),
      cell: (row) =>
        column === 'seller-order' && row.sellerOrderReference !== null ? (
          orderOf(row, row.sellerOrderId, row.sellerOrderReference)
        ) : (
          <OptionalLedgerCell column={column} row={row} currency={row.currency} zone={zone} />
        ),
    })),
  ];

  return (
    <SuperTable<MarketLedgerRow>
      caption={tl('caption')}
      rows={rows}
      rowId={(row) => row.entryId}
      rowName={(row) => tl('row-name', { id: shortId(row.entryId) })}
      columns={defs}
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
      minWidthClass={defs.length > 6 ? 'lg:min-w-300' : 'lg:min-w-240'}
    />
  );
}
