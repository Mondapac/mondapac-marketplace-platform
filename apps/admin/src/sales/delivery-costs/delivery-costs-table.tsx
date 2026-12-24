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
import { formatMoney } from '../../pricing/format.ts';
import { known } from '../../sellers/format.ts';
import { FallbackId } from '../../orders/fallback-id.tsx';
import { EmptyWord, MoneyCell, OrderLink, StoreCell, TimeCell } from '../cells.tsx';
import { CustomerCell } from '../customer-cell.tsx';
import { MONEY_COLUMNS, type OptionalColumn } from './delivery-costs-columns.ts';
import {
  DELIVERY_METHODS,
  FLEETS,
  NO_NET_STATUSES,
  STAGES,
  type DeliveryCostRow,
} from './delivery-costs-types.ts';

const STAGE_TONE: Record<string, BadgeTone> = {
  'awaiting-acceptance': 'attention',
  'to-prepare': 'attention',
  ready: 'info',
  shipped: 'info',
  delivered: 'success',
  cancelled: 'neutral',
  refunded: 'neutral',
};

/** A fleet's name; a code the panel does not know shows as the server sent it. */
function useFleetName(): (code: string) => string {
  const t = useTranslations('delivery-costs');
  return (code) => {
    const fleet = FLEETS.find((value) => value === code);
    return fleet === undefined ? code : t(`fleet.${fleet}`);
  };
}

/** The stage as a badge; Cost over cap under it when the row is flagged. */
function StageCell({ row }: { readonly row: DeliveryCostRow }) {
  const t = useTranslations('delivery-costs');
  const stage = known(row.stage, STAGES);
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge tone={STAGE_TONE[stage] ?? 'neutral'}>{t(`stage.${stage}`)}</Badge>
      {row.costOverCap ? (
        <span title={t('cost-over-cap-title')}>
          <Badge tone="attention">{t('cost-over-cap')}</Badge>
        </span>
      ) : null}
    </div>
  );
}

/** The platform's net on the delivery; a loss is said in words and marked, not by colour alone. */
function NetCell({
  row,
  available,
}: {
  readonly row: DeliveryCostRow;
  readonly available: boolean;
}) {
  const t = useTranslations('delivery-costs');
  const locale = useLocale();
  const reason = NO_NET_STATUSES.find((value) => value === row.netStatus);
  if (available && row.net === null && reason !== undefined) {
    return (
      <EmptyWord>
        <span className="whitespace-nowrap" title={t(`no-net-title.${reason}`)}>
          {t(`no-net.${reason}`)}
        </span>
      </EmptyWord>
    );
  }
  if (!available || row.net === null) {
    return (
      <EmptyWord>
        <span className="whitespace-nowrap" title={t('not-available-title')}>
          {t('not-available')}
        </span>
      </EmptyWord>
    );
  }
  // The net can be below zero (the platform lost money): `formatMoney` takes magnitudes only, so
  // the sign is written here, as a real minus, and the loss is also said in words.
  const loss = row.net.amount.startsWith('-');
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <span className="font-medium whitespace-nowrap tabular-nums">
        {loss ? '\u2212' : ''}
        {formatMoney(
          { ...row.net, amount: loss ? row.net.amount.slice(1) : row.net.amount },
          locale,
        )}
      </span>
      {loss ? <Badge tone="critical">{t('loss')}</Badge> : null}
    </span>
  );
}

/**
 * The deliveries of one page, from one column definition (`SuperTable`): a box to select the row,
 * the order reference, the stage, then the columns the admin chose in their order, and the row
 * Actions menu last. From 1024 px a table; below it each delivery is a card with labelled lines.
 * The fallback, absorbed, fees and net columns come from shipping: when `costsAvailable` is false
 * they say "Not available" and never a zero.
 */
export function DeliveryCostsTable({
  rows,
  columns,
  zone,
  costsAvailable,
  selection,
  empty,
  skeletonRows,
  actions,
}: {
  readonly rows: readonly DeliveryCostRow[];
  readonly columns: readonly OptionalColumn[];
  readonly zone: string;
  /** False when shipping's side of the page could not be read. */
  readonly costsAvailable: boolean;
  readonly selection: RowSelectionState;
  readonly empty?: ReactNode;
  /** The first load: this many skeleton rows in place of `rows` and `empty`. */
  readonly skeletonRows?: number;
  readonly actions: (row: DeliveryCostRow) => readonly MenuItem[];
}) {
  const t = useTranslations('delivery-costs');
  const to = useTranslations('orders');
  const fleetName = useFleetName();
  const unavailable = (
    <EmptyWord>
      <span className="whitespace-nowrap" title={t('not-available-title')}>
        {t('not-available')}
      </span>
    </EmptyWord>
  );
  /** Shipping's money: not available without shipping's side, none when nothing was paid beyond. */
  const extraMoney = (row: DeliveryCostRow, value: 'absorbed' | 'feesPaid'): ReactNode => {
    if (!costsAvailable || row.extra === null) return unavailable;
    const money = row.extra[value];
    return money === null ? (
      <EmptyWord>{t('none')}</EmptyWord>
    ) : (
      <MoneyCell money={money} zeroWord={t('none')} />
    );
  };
  const content = (column: OptionalColumn, row: DeliveryCostRow): ReactNode => {
    switch (column) {
      case 'store':
        return <StoreCell storeName={row.storeName} sellerId={row.sellerId} />;
      case 'customer':
        return <CustomerCell customer={row.customer} accountId={row.accountId} />;
      case 'paid':
        return <TimeCell at={row.paidAt} zone={zone} />;
      case 'delivery':
        return to(`delivery-method.${known(row.deliveryMethod, DELIVERY_METHODS)}`);
      case 'fleet':
        return <span className="break-words">{fleetName(row.fleet)}</span>;
      case 'fleet-price':
        return row.fleetPrice === null ? unavailable : <MoneyCell money={row.fleetPrice} />;
      case 'margin':
        return row.margin === null ? unavailable : <MoneyCell money={row.margin} />;
      case 'buyer-paid':
        return <MoneyCell money={row.buyerPaid} />;
      case 'fallback': {
        if (!costsAvailable || row.extra === null) return unavailable;
        const extra = row.extra;
        if (extra.fallbackFleet === null) return <EmptyWord>{t('no-fallback')}</EmptyWord>;
        return (
          <div className="flex min-w-0 flex-col items-start gap-1">
            <span className="break-words">{fleetName(extra.fallbackFleet)}</span>
            {extra.bookedPrice === null ? (
              <EmptyWord>{t('price-unreadable')}</EmptyWord>
            ) : (
              <MoneyCell money={extra.bookedPrice} />
            )}
          </div>
        );
      }
      case 'absorbed':
        return extraMoney(row, 'absorbed');
      case 'fees':
        return extraMoney(row, 'feesPaid');
      case 'net':
        return <NetCell row={row} available={costsAvailable} />;
      case 'seller-order':
        return <FallbackId id={row.sellerOrderId} label={row.reference} />;
    }
  };

  const defs: SuperColumn<DeliveryCostRow>[] = [
    {
      id: 'order',
      header: t('col.order'),
      primary: true,
      cell: (row) => <OrderLink orderId={row.orderId} reference={row.reference} />,
    },
    { id: 'stage', header: t('col.stage'), corner: true, cell: (row) => <StageCell row={row} /> },
    ...columns.map((column): SuperColumn<DeliveryCostRow> => ({
      id: column,
      header: t(`col.${column}`),
      numeric: MONEY_COLUMNS.includes(column),
      // A store name keeps a readable width when the money columns are crowded.
      ...(column === 'store' ? { headClassName: 'lg:min-w-28' } : {}),
      ...(column === 'paid' ? { skeleton: 'date' as const } : {}),
      cell: (row) => content(column, row),
    })),
  ];

  return (
    <SuperTable<DeliveryCostRow>
      caption={t('title')}
      rows={rows}
      rowId={(row) => row.sellerOrderId}
      rowName={(row) => t('row-name', { id: row.reference })}
      columns={defs}
      rowLink={{
        href: (row) => `/orders/${encodeURIComponent(row.orderId)}`,
        primaryHasLink: true,
      }}
      selection={{
        state: selection,
        labels: {
          page: t('select.page'),
          pageShort: t('select.page-short'),
          row: (name) => t('select.row', { name }),
        },
      }}
      actions={{
        header: t('actions.header'),
        label: (name) => t('actions.for', { name }),
        items: actions,
      }}
      empty={empty}
      {...(skeletonRows === undefined ? {} : { skeletonRows })}
      // The money columns are narrow, so the table gets the width of its columns and no more:
      // seven fit a 1280 px screen without a sideways scroll, with or without the cost figures.
      minWidthClass={
        columns.length > 9
          ? 'lg:min-w-480'
          : columns.length > 7
            ? 'lg:min-w-320'
            : columns.length > 4
              ? 'lg:min-w-240'
              : 'lg:min-w-240'
      }
    />
  );
}
