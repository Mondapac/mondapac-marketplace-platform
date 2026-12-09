'use client';

import { SuperTable, type MenuItem, type RowSelectionState, type SuperColumn } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { CustomerCell } from '../sales/customer-cell.tsx';
import { MoneyCell, OrderLink, TimeCell } from '../sales/cells.tsx';
import { known } from '../sellers/format.ts';
import { DeadlineCell, ItemsCell, NextStepCell, SellersCell, StepsCell } from './orders-cells.tsx';
import type { Tab } from './orders-query.ts';
import type { OrderColumn } from './orders-columns.ts';
import { orderHref, type CustomerOrigin } from './order-href.ts';
import { displayStatusOf, OrderStatusBadge } from './status-badge.tsx';
import { PAYMENT_STATES, type AdminOrderRow } from './types.ts';

/**
 * The orders of one page, from one column definition (`SuperTable`): a box to select the row, the
 * reference, the status, then the columns the admin chose in their order, and the row Actions menu
 * last. From 1024 px a table; below it each order is a card with labelled lines (the reference as
 * its title, the status in its corner). Times are in `zone`, the viewer's own zone (named in the Help panel
 * and the account menu, not on the page).
 */
export function OrdersTable({
  rows,
  columns,
  zone,
  tab = 'all',
  now = new Date(),
  selection,
  empty,
  skeletonRows,
  actions,
  fromCustomer,
}: {
  readonly rows: readonly AdminOrderRow[];
  readonly columns: readonly OrderColumn[];
  readonly zone: string;
  /** The chip on show: the part that put the order in it is drawn bold in the Sellers column. */
  readonly tab?: Tab;
  /** The clock the deadlines are measured from (the page's render). */
  readonly now?: Date;
  readonly selection: RowSelectionState;
  /** Shown in place of the rows when there are none, under the column headers. */
  readonly empty?: ReactNode;
  /** The first load: this many skeleton rows in place of `rows` and `empty`. */
  readonly skeletonRows?: number;
  /** The Actions menu of a row; a row with no items has none. */
  readonly actions: (row: AdminOrderRow) => readonly MenuItem[];
  /** Opened from a customer's page: each order's Back returns to that tab. */
  readonly fromCustomer?: CustomerOrigin;
}) {
  const t = useTranslations('orders');
  const content = (column: OrderColumn, order: AdminOrderRow): ReactNode => {
    switch (column) {
      case 'placed':
        return <TimeCell at={order.createdAt} zone={zone} />;
      case 'paid':
        return <TimeCell at={order.confirmedAt} zone={zone} empty={t('not-yet')} />;
      case 'payment':
        return t(`payment.${known(order.paymentState, PAYMENT_STATES)}`);
      case 'customer':
        return (
          // A floor under the column, so an address is not broken in the middle of a word.
          <div className="min-w-44">
            <CustomerCell customer={order.customer} accountId={order.accountId} />
          </div>
        );
      case 'sellers':
        return <SellersCell order={order} tab={tab} />;
      case 'items':
        return <ItemsCell order={order} />;
      case 'steps':
        return <StepsCell order={order} tab={tab} />;
      case 'deadline':
        return <DeadlineCell order={order} zone={zone} now={now} />;
      case 'next-step':
        return <NextStepCell order={order} tab={tab} />;
      case 'total':
        return <MoneyCell money={order.total} strong />;
    }
  };

  const defs: SuperColumn<AdminOrderRow>[] = [
    {
      id: 'order',
      header: t('col.order'),
      primary: true,
      cell: (order) => (
        <OrderLink
          orderId={order.orderId}
          reference={order.reference}
          href={orderHref(order.orderId, fromCustomer)}
        />
      ),
    },
    {
      id: 'status',
      header: t('col.status'),
      corner: true,
      cell: (order) => <OrderStatusBadge status={displayStatusOf(order)} />,
    },
    ...columns.map((column): SuperColumn<AdminOrderRow> => ({
      id: column,
      header: t(`col.${column}`),
      numeric: column === 'total',
      ...(column === 'placed' || column === 'paid' ? { skeleton: 'date' as const } : {}),
      cell: (order) => content(column, order),
    })),
  ];

  return (
    <SuperTable<AdminOrderRow>
      caption={t('title')}
      rows={rows}
      rowId={(order) => order.orderId}
      rowName={(order) => t('row-name', { id: order.reference })}
      columns={defs}
      rowLink={{ href: (row) => orderHref(row.orderId, fromCustomer), primaryHasLink: true }}
      selection={{
        state: selection,
        labels: {
          page: t('select.page'),
          pageShort: t('select.page-short'),
          row: (name) => t('select.row', { name }),
        },
      }}
      actions={{
        header: t('row-actions.header'),
        label: (name) => t('row-actions.for', { name }),
        items: actions,
      }}
      empty={empty}
      {...(skeletonRows === undefined ? {} : { skeletonRows })}
      minWidthClass={columns.length > 4 ? 'lg:min-w-300' : 'lg:min-w-240'}
    />
  );
}
