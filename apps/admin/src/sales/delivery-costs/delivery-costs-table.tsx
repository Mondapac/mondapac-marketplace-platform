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
import { known } from '../../sellers/format.ts';
import { FallbackId } from '../../orders/fallback-id.tsx';
import { shortId } from '../../shared/short-id.ts';
import { EmptyWord, MoneyCell, OrderLink, StoreCell, TimeCell } from '../cells.tsx';
import { CustomerCell } from '../customer-cell.tsx';
import { MONEY_COLUMNS, type OptionalColumn } from './delivery-costs-columns.ts';
import { signedMinor } from './report/report-format.ts';
import {
  DELIVERY_METHODS,
  FLEETS,
  FREE_DELIVERY,
  NO_RESULT_STATUSES,
  PRICE_SOURCES,
  STAGES,
  type DeliveryCostRow,
  type DeliveryCosts,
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

/** A muted word for a value that is not there; `title` says why. */
function Word({ text, title }: { readonly text: string; readonly title?: string }) {
  return (
    <EmptyWord>
      <span title={title}>{text}</span>
    </EmptyWord>
  );
}

/** What the courier cost, or the result: the amount, or the words for why there is none. */
function CostCell({
  costs,
  column,
}: {
  readonly costs: DeliveryCosts;
  readonly column: 'courier-cost' | 'result';
}) {
  const t = useTranslations('delivery-costs');
  const locale = useLocale();
  const money = column === 'result' ? costs.result : costs.courierCost;
  const told = (['confirmed', 'estimate'] as const).find((value) => value === costs.status);
  if (money === null) {
    const reason = NO_RESULT_STATUSES.find((value) => value === costs.status);
    return reason === undefined ? (
      <Word text={t('not-available')} title={t('not-available-title')} />
    ) : (
      <Word
        text={t(`${column === 'result' ? 'no-result' : 'no-cost'}.${reason}`)}
        title={t(`no-result-title.${reason}`)}
      />
    );
  }
  if (column === 'result') {
    // A loss is said in words and marked, not by the sign or a colour alone.
    return (
      <span className="inline-flex flex-col items-start gap-1 lg:items-end lg:rtl:items-start">
        <span className="font-medium whitespace-nowrap tabular-nums">
          {signedMinor(money.amount, money.currency, locale)}
        </span>
        {money.amount.startsWith('-') ? <Badge tone="critical">{t('loss')}</Badge> : null}
      </span>
    );
  }
  return (
    <span className="inline-flex flex-col items-start lg:items-end lg:rtl:items-start">
      <MoneyCell money={money} />
      {told === undefined ? null : (
        <span className="text-xs text-fg-muted" title={t(`${told}-title`)}>
          {t(`cost-status.${told}`)}
        </span>
      )}
    </span>
  );
}

/**
 * The deliveries of one page, from one column definition (`SuperTable`): a box to select the row,
 * the order reference, the stage, then the columns the admin chose in their order, and the row
 * Actions menu last. From 1024 px a table; below it each delivery is a card with labelled lines.
 * A value that is missing is said in words, never as a zero.
 */
export function DeliveryCostsTable({
  rows,
  columns,
  zone,
  selection,
  empty,
  skeletonRows,
  actions,
}: {
  readonly rows: readonly DeliveryCostRow[];
  readonly columns: readonly OptionalColumn[];
  readonly zone: string;
  readonly selection: RowSelectionState;
  readonly empty?: ReactNode;
  /** The first load: this many skeleton rows in place of `rows` and `empty`. */
  readonly skeletonRows?: number;
  readonly actions: (row: DeliveryCostRow) => readonly MenuItem[];
}) {
  const t = useTranslations('delivery-costs');
  const to = useTranslations('orders');
  const locale = useLocale();
  const fleetName = useFleetName();
  const unavailable = <Word text={t('not-available')} title={t('not-available-title')} />;
  const notRecorded = <Word text={t('not-recorded')} />;
  const none = t('none');
  /** The columns that need the costs key; without the figures they say so, never a zero. */
  const costContent = (column: OptionalColumn, costs: DeliveryCosts | null): ReactNode => {
    if (costs === null) return unavailable;
    const { fallback } = costs;
    switch (column) {
      case 'courier':
        return costs.courier === null ? (
          notRecorded
        ) : (
          <span className="break-words">{fleetName(costs.courier)}</span>
        );
      case 'courier-cost':
      case 'result':
        return <CostCell costs={costs} column={column} />;
      case 'fleet-price':
        return costs.fleetPrice === null ? notRecorded : <MoneyCell money={costs.fleetPrice} />;
      case 'margin':
        return costs.margin === null
          ? notRecorded
          : signedMinor(costs.margin.amount, costs.margin.currency, locale);
      case 'fallback':
        if (fallback === null) return <EmptyWord>{t('no-fallback')}</EmptyWord>;
        return (
          <div className="flex min-w-0 flex-col items-start gap-1">
            <span className="break-words">{fleetName(fallback.fleet)}</span>
            {fallback.price === null ? (
              <EmptyWord>{t('price-unreadable')}</EmptyWord>
            ) : (
              <MoneyCell money={fallback.price} />
            )}
          </div>
        );
      case 'absorbed':
        if (fallback === null) return <EmptyWord>{none}</EmptyWord>;
        return fallback.absorbed === null ? (
          <Word text={t('no-result.unknown')} title={t('no-result-title.unknown')} />
        ) : (
          <MoneyCell money={fallback.absorbed} zeroWord={none} />
        );
      case 'courier-price': {
        if (costs.courierPrice === null) return <CostCell costs={costs} column="courier-cost" />;
        const source = PRICE_SOURCES.find((value) => value === costs.priceSource);
        return (
          <span className="inline-flex flex-col items-start lg:items-end lg:rtl:items-start">
            <MoneyCell money={costs.courierPrice} />
            {source === undefined ? null : (
              <span className="text-xs text-fg-muted">{t(`price-source.${source}`)}</span>
            )}
          </span>
        );
      }
      case 'other-invoice-charges': {
        const { amount, currency } = costs.otherInvoiceCharges;
        return amount === '0' ? (
          <EmptyWord>{none}</EmptyWord>
        ) : (
          signedMinor(amount, currency, locale)
        );
      }
      case 'fees':
        return <MoneyCell money={costs.fees} zeroWord={none} />;
      case 'credited-by-mistake':
        return <MoneyCell money={costs.creditedByMistake} zeroWord={none} />;
      default:
        return null;
    }
  };
  const content = (column: OptionalColumn, row: DeliveryCostRow): ReactNode => {
    switch (column) {
      case 'store':
        return <StoreCell storeName={row.storeName} sellerId={row.sellerId} />;
      case 'customer':
        return row.customer === null && row.accountId === null ? (
          <Word text={t('not-available')} />
        ) : (
          <CustomerCell customer={row.customer} accountId={row.accountId ?? ''} />
        );
      case 'paid':
        return <TimeCell at={row.paidAt} zone={zone} />;
      case 'delivery':
        return to(`delivery-method.${known(row.deliveryMethod, DELIVERY_METHODS)}`);
      case 'state':
        return row.state ?? notRecorded;
      case 'fleet':
        return row.fleet === null ? (
          notRecorded
        ) : (
          <span className="break-words">{fleetName(row.fleet)}</span>
        );
      case 'delivery-price':
        return <MoneyCell money={row.deliveryPrice} />;
      case 'free-delivery':
        return <MoneyCell money={row.freeDelivery} zeroWord={none} />;
      case 'free-delivery-reason': {
        if (/^0+$/.test(row.freeDelivery.amount)) return <EmptyWord>{none}</EmptyWord>;
        const reason = FREE_DELIVERY.find((value) => value === row.freeDeliveryReason);
        return reason === undefined ? notRecorded : t(`free-reason.${reason}`);
      }
      case 'refunded':
        return <MoneyCell money={row.refunded} zeroWord={none} />;
      case 'buyer-paid':
        return <MoneyCell money={row.buyerPaid} />;
      case 'seller-order':
        return <FallbackId id={row.sellerOrderId} label={shortId(row.sellerOrderId)} />;
      default:
        return costContent(column, row.costs);
    }
  };

  const defs: SuperColumn<DeliveryCostRow>[] = [
    {
      id: 'order',
      header: t('col.order'),
      primary: true,
      cell: (row) => (
        <OrderLink orderId={row.orderId} reference={row.reference ?? shortId(row.orderId)} short />
      ),
    },
    { id: 'stage', header: t('col.stage'), corner: true, cell: (row) => <StageCell row={row} /> },
    ...columns.map((column): SuperColumn<DeliveryCostRow> => ({
      id: column,
      header: t(`col.${column}`),
      numeric: MONEY_COLUMNS.includes(column),
      // A store name keeps a readable width when the money columns are crowded, and the name of a
      // money column goes on two lines before its amounts push the next column out of sight.
      ...(column === 'store' ? { headClassName: 'lg:min-w-28' } : {}),
      ...(MONEY_COLUMNS.includes(column) ? { headClassName: 'lg:whitespace-normal' } : {}),
      ...(column === 'paid' ? { skeleton: 'date' as const } : {}),
      cell: (row) => content(column, row),
    })),
  ];

  return (
    // Ten columns, seven of them amounts: with less space between them Result, the last one, stays
    // in sight on a 1280 px screen beside the menu.
    <div className="lg:[&_td]:px-2 lg:[&_th]:px-2">
      <SuperTable<DeliveryCostRow>
        caption={t('title')}
        rows={rows}
        rowId={(row) => row.sellerOrderId}
        rowName={(row) => t('row-name', { id: row.reference ?? shortId(row.orderId) })}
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
        minWidthClass={
          columns.length > 12
            ? 'lg:min-w-480'
            : columns.length > 8
              ? 'lg:min-w-320'
              : 'lg:min-w-240'
        }
      />
    </div>
  );
}
