'use client';

import {
  LedgerTotals,
  type ListPagingMode,
  type MenuItem,
  type PagedAnswer,
  type PagedFilterField,
  type PagedListConfig,
  type SuperColumn,
} from '@mondapac/ui';
import { ltr } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef, useState } from 'react';
import { shortInstant } from '../../catalog/format.ts';
import { DATE_PRESETS, isDatePreset, presetRange } from '../../orders/date-presets.ts';
import { shortId } from '../../orders/status.ts';
import { exponentOf, formatMinor } from '../../price/money.ts';
import { numberFormat } from '../../shared/intl.ts';
import { PagedSuperList } from '../../shared/paged-super-list.tsx';
import {
  AMOUNT_STEPS,
  PAYOUT_ORDERS_SAVED_KEY,
  PAYOUT_ORDER_VIEWS,
  type PayoutOrder,
  type PayoutOrderParts,
  type PayoutOrdersAnswer,
} from './types.ts';
import { isGivenBack } from '../payout-types.ts';

/** The seller's own part of the order; the API names the action when it may be opened. */
const orderHref = ({ sellerOrderId, actions }: PayoutOrder): string | undefined =>
  actions.includes('open-order') ? `/orders/${encodeURIComponent(sellerOrderId)}` : undefined;

const COLUMNS = ['sales', 'delivery', 'commission', 'rate', 'refunds', 'net'] as const;
const MORE_COLUMNS = ['other', 'paid', 'order-id'] as const;
/** A reference or a whole id fits in it. */
const SEARCH_MAX = 64;

/**
 * What each order gave one payout, as a super list: sales, delivery, commission with the rate
 * stored with the order, refunds and net, a tab for the orders with refunds and one for those with
 * another line, then the totals of the whole payout down to the amount transferred.
 */
export function PayoutOrders({
  payoutId,
  currency,
  paging,
  zone,
  accountId,
  marketId,
  csrfToken,
}: {
  readonly payoutId: string;
  readonly currency: string;
  readonly paging: ListPagingMode;
  /** The IANA zone of the times and of the date presets (ADR-0005). */
  readonly zone: string;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('payouts.orders');
  const tp = useTranslations('sales-lists.date-preset');
  const locale = useLocale();
  const [answer, setAnswer] = useState<PayoutOrdersAnswer | null>(null);
  const endpoint = `commission-payouts/seller/payouts/${encodeURIComponent(payoutId)}/orders`;

  /** A charge has its minus in front of the currency sign in every reading direction. */
  const money = useCallback(
    (amount: string) =>
      amount.startsWith('-')
        ? ltr(`−${formatMinor(amount.slice(1), currency, locale)}`, locale)
        : formatMinor(amount, currency, locale),
    [currency, locale],
  );
  const nameOf = useCallback(
    (order: PayoutOrder) => order.reference ?? t('order', { id: shortId(order.sellerOrderId) }),
    [t],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<PayoutOrder> => {
      const unknown = <span className="text-fg-muted">{t('unknown')}</span>;
      switch (id) {
        case 'order':
          return {
            id,
            header,
            primary: true,
            cell: (order) => <OrderLink order={order} name={nameOf(order)} />,
          };
        case 'rate':
          return {
            id,
            header,
            numeric: true,
            cell: ({ commissionRate: rate }) => {
              if (rate === null) return unknown;
              const percent = (bps: number) =>
                numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
                  bps / 10_000,
                );
              return rate.minBps === rate.maxBps
                ? percent(rate.minBps)
                : t('rate-range', { from: percent(rate.minBps), to: percent(rate.maxBps) });
            },
          };
        case 'net':
          return {
            id,
            header,
            numeric: true,
            cell: ({ net, parts }) => (
              <span className="flex flex-col lg:items-end">
                <span className="font-medium">{money(net)}</span>
                {parts === null || parts.other === '0' ? null : (
                  <span className="text-xs font-normal text-fg-muted">
                    {t('with-other', { amount: money(parts.other) })}
                  </span>
                )}
              </span>
            ),
          };
        case 'paid':
          return {
            id,
            header,
            skeleton: 'date',
            cell: ({ paidAt }) =>
              paidAt === null ? (
                unknown
              ) : (
                <time dateTime={paidAt}>{shortInstant(paidAt, locale, zone)}</time>
              ),
          };
        case 'order-id':
          return {
            id,
            header,
            cell: ({ orderId }) =>
              orderId === null ? (
                unknown
              ) : (
                <code className="font-mono text-sm whitespace-nowrap" title={orderId}>
                  {shortId(orderId)}
                </code>
              ),
          };
        default:
          return {
            id,
            header,
            numeric: true,
            cell: ({ parts }) =>
              parts === null ? unknown : money(parts[id as keyof PayoutOrderParts]),
          };
      }
    },
    [t, locale, money, nameOf, zone],
  );

  const rowActions = useCallback(
    (order: PayoutOrder): readonly MenuItem[] => {
      const href = orderHref(order);
      return href === undefined
        ? []
        : [
            {
              id: 'open-order',
              label: t('actions.open-order'),
              onSelect: () => window.location.assign(href),
            },
          ];
    },
    [t],
  );

  const config: PagedListConfig<PayoutOrder> = useMemo(() => {
    const orders = (of: 'date' | 'amount' | 'charge') =>
      [t(`sort.${of}.first`), t(`sort.${of}.second`)] as const;
    return {
      ns: 'payouts.orders',
      endpoint,
      exportEndpoint: `${endpoint}/export`,
      exportName: 'payout-orders',
      exportKeepsSort: true,
      exportSelected: true,
      // Order, the amounts and the currency are always in the file.
      exportColumns: { rate: null, other: null, paid: null, 'order-id': null },
      rowId: (order) => order.sellerOrderId,
      rowName: nameOf,
      tabs: PAYOUT_ORDER_VIEWS,
      tabParam: 'view',
      search: { max: SEARCH_MAX, saved: false },
      sorts: [
        { id: 'paid', orders: orders('date'), defaultDirection: 'desc' },
        { id: 'net', orders: orders('amount'), defaultDirection: 'desc' },
        { id: 'sales', orders: orders('amount'), defaultDirection: 'desc' },
        // The API sorts a charge by its size, so the largest comes first with `desc`.
        { id: 'commission', orders: orders('charge'), defaultDirection: 'desc' },
        { id: 'refunds', orders: orders('charge'), defaultDirection: 'desc' },
      ],
      defaultSort: 'paid',
      fixedColumns: ['order'],
      optionalColumns: [...COLUMNS, ...MORE_COLUMNS],
      defaultColumns: COLUMNS,
      columnDefs,
      rowActions,
      hideEmptyActions: true,
      icon: 'search',
      savedKey: PAYOUT_ORDERS_SAVED_KEY,
      savedViews: true,
    };
  }, [t, endpoint, nameOf, columnDefs, rowActions]);

  const fields: readonly PagedFilterField[] = useMemo(() => {
    const exponent = exponentOf(currency);
    const whole = numberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0 });
    const steps = AMOUNT_STEPS.map((step) => ({
      value: `${step}${'0'.repeat(exponent)}`,
      label: whole.format(Number(step)),
    }));
    return [
      {
        id: 'paid',
        label: t('filter.name.paid'),
        range: { from: 'from', to: 'to' },
        options: DATE_PRESETS.map((value) => ({ value, label: tp(value) })),
      },
      { id: 'minAmount', label: t('filter.name.minAmount'), options: steps },
      { id: 'maxAmount', label: t('filter.name.maxAmount'), options: steps },
    ];
  }, [t, tp, currency, locale]);
  const dateRange = useCallback(
    (preset: string) => (isDatePreset(preset) ? presetRange(preset, zone, new Date()) : null),
    [zone],
  );

  // The answers carry the counts of the tabs, so they need no request of their own: with no filter
  // the counts of the whole payout, else those of the next answer, which follows the new filter.
  const whole = useRef<PayoutOrdersAnswer['counts'] | null>(null);
  const tellCounts = useRef<(answer: PayoutOrdersAnswer) => void>(() => undefined);
  const loadCounts = useCallback(
    (filters: Readonly<Record<string, string>>) =>
      new Promise<PayoutOrdersAnswer['counts']>((resolve) => {
        const clean = Object.keys(filters).length === 0;
        if (clean && whole.current !== null) resolve(whole.current);
        else tellCounts.current = (next) => resolve(clean ? next.wholeCounts : next.counts);
      }),
    [],
  );
  const onAnswer = useCallback((page: PagedAnswer<PayoutOrder>) => {
    const next = page as PayoutOrdersAnswer;
    setAnswer(next);
    whole.current = next.wholeCounts;
    tellCounts.current(next);
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <PagedSuperList<PayoutOrder>
        config={config}
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        csrfToken={csrfToken}
        fields={fields}
        dateRange={dateRange}
        loadCounts={loadCounts}
        onAnswer={onAnswer}
        embedded
      />
      {answer === null ? null : <Totals answer={answer} money={money} />}
    </div>
  );
}

/** The whole payout in one line of sums: what its orders gave, what was kept, what is transferred. */
function Totals({
  answer: { totals, netted, transfer },
  money,
}: {
  readonly answer: PayoutOrdersAnswer;
  readonly money: (amount: string) => string;
}) {
  const t = useTranslations('payouts.orders');
  const part = (id: keyof PayoutOrderParts) => ({
    id,
    label: t(`col.${id}`),
    value: money(totals[id]),
  });
  return (
    <section aria-labelledby="payout-totals" className="flex flex-col gap-3">
      <h3 id="payout-totals" className="font-semibold">
        {t('totals.title')}
      </h3>
      <LedgerTotals
        items={[
          part('sales'),
          part('delivery'),
          part('commission'),
          part('refunds'),
          ...(totals.other === '0' ? [] : [part('other')]),
          { id: 'net', label: t('totals.net'), value: money(totals.net) },
          {
            id: 'netted',
            label: t(isGivenBack(netted) ? 'totals.given-back' : 'totals.netted'),
            value: money(netted === '0' ? netted : `-${netted}`),
          },
          { id: 'transfer', label: t('totals.transfer'), value: money(transfer), emphasis: true },
        ]}
      />
      {totals.withoutParts === 0 ? null : (
        <p className="text-sm text-fg-muted">
          {t('totals.without-parts', { count: totals.withoutParts })}
        </p>
      )}
    </section>
  );
}

function OrderLink({ order, name }: { readonly order: PayoutOrder; readonly name: string }) {
  const href = orderHref(order);
  return href === undefined ? (
    <span className="whitespace-nowrap" title={order.sellerOrderId}>
      {name}
    </span>
  ) : (
    <a
      className="whitespace-nowrap font-medium text-link underline"
      href={href}
      title={order.sellerOrderId}
    >
      <bdi>{name}</bdi>
    </a>
  );
}
