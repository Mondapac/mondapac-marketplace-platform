'use client';

import {
  Banner,
  Button,
  EmptyState,
  LedgerTable,
  LedgerTotals,
  type BadgeTone,
  type LedgerRow,
  type LedgerTotalItem,
} from '@mondapac/ui';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { DisputedOrders } from '../disputes/disputed-orders.tsx';
import type { OwnDispute } from '../disputes/types.ts';
import { shortInstant } from '../catalog/format.ts';
import { formatMinor } from '../price/money.ts';
import { PayoutSections } from './payout-sections.tsx';
import type { PayoutsInitial } from './payout-types.ts';
import type { Ledger, LedgerEntry, LedgerKind } from './types.ts';

const PAGE = 20;
const TONE: Record<LedgerKind, BadgeTone> = {
  sale: 'success',
  shipping: 'info',
  commission: 'attention',
  'refund-sale': 'critical',
  'refund-shipping': 'critical',
  'refund-commission': 'info',
  'dispute-debit': 'critical',
  'dispute-reinstate': 'success',
  'cashback-seller': 'attention',
  'refund-cashback-seller': 'info',
  'commission-tax': 'attention',
  'refund-commission-tax': 'info',
  'seller-points': 'attention',
  'seller-points-tax': 'attention',
  'refund-seller-points': 'info',
  'refund-seller-points-tax': 'info',
};
type Totals = Ledger['totals'];

/**
 * The totals tiles: what was sold and charged, what refunds took back (goods and delivery fees),
 * the commission returned on them, disputes, cashback and the tax on the commission (each only once
 * there is any) and the balance, which may be negative.
 */
function totalItems(
  totals: Totals,
  t: (key: string) => string,
  money: (amount: string) => string,
): LedgerTotalItem[] {
  const refunds = BigInt(totals.refundedSales) + BigInt(totals.refundedShipping);
  const disputes = BigInt(totals.disputeDebits) - BigInt(totals.disputeReinstated);
  const { commissionTax = '0', refundedCommissionTax = '0' } = totals;
  const { sellerPoints = '0', sellerPointsTax = '0' } = totals;
  return [
    { id: 'sales', label: t('totals.sales'), value: money(totals.sales) },
    { id: 'shipping', label: t('totals.shipping'), value: money(totals.shipping) },
    { id: 'commission', label: t('totals.commission'), value: money(totals.commission) },
    { id: 'refunds', label: t('totals.refunds'), value: money(refunds.toString()) },
    {
      id: 'refunded-commission',
      label: t('totals.refunded-commission'),
      value: money(totals.refundedCommission),
    },
    ...(totals.disputeDebits === '0' && totals.disputeReinstated === '0'
      ? []
      : [{ id: 'disputes', label: t('totals.disputes'), value: money(disputes.toString()) }]),
    ...(totals.sellerCashback === '0'
      ? []
      : [
          {
            id: 'seller-cashback',
            label: t('totals.seller-cashback'),
            value: money(totals.sellerCashback),
          },
        ]),
    ...(commissionTax === '0' && refundedCommissionTax === '0'
      ? []
      : [
          {
            id: 'commission-tax',
            label: t('totals.commission-tax'),
            value: money(commissionTax),
          },
          {
            id: 'refunded-commission-tax',
            label: t('totals.refunded-commission-tax'),
            value: money(refundedCommissionTax),
          },
        ]),
    ...(sellerPoints === '0' && sellerPointsTax === '0'
      ? []
      : [
          { id: 'seller-points', label: t('totals.seller-points'), value: money(sellerPoints) },
          {
            id: 'seller-points-tax',
            label: t('totals.seller-points-tax'),
            value: money(sellerPointsTax),
          },
        ]),
    {
      id: 'balance',
      label: t('totals.balance'),
      value: money(totals.balance),
      emphasis: true,
    },
  ];
}

const shortId = (id: string): string => id.slice(-8).toUpperCase();

/** The seller's earnings: totals (sales, shipping, commission, balance) and the ledger. */
export function Earnings({
  initial,
  disputes = [],
  supportEmail = '',
  payouts,
  accountId = '',
  marketId = '',
}: {
  readonly initial: Ledger;
  /** The orders a dispute holds now, listed in a card above the ledger. */
  readonly disputes?: readonly OwnDispute[];
  /** Where "Contact us" on a disputed order writes to. */
  readonly supportEmail?: string;
  /** The next payout, the money on hold and the payout history; absent shows none of them. */
  readonly payouts?: PayoutsInitial;
  /** The signed-in account and the Market: the key of the seller's own list preferences. */
  readonly accountId?: string;
  readonly marketId?: string;
}) {
  const t = useTranslations('earnings');
  const locale = useLocale();
  const zone = useTimeZone();
  const [entries, setEntries] = useState<readonly LedgerEntry[]>(initial.entries);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const { currency, totals } = initial;
  const money = (amount: string) => formatMinor(amount, currency, locale);

  async function more() {
    if (cursor === null || loading) return;
    setLoading(true);
    setFailed(false);
    const result = await callApi<Ledger>(
      'GET',
      `commission-payouts/seller/ledger?limit=${PAGE}&cursor=${encodeURIComponent(cursor)}`,
    );
    setLoading(false);
    if (!result.ok) {
      if (result.failure.status === 401) window.location.assign('/session-ended');
      else setFailed(true);
      return;
    }
    const known = new Set(entries.map((entry) => entry.entryId));
    setEntries([...entries, ...result.body.entries.filter((e) => !known.has(e.entryId))]);
    setCursor(result.body.nextCursor);
  }

  const rows: LedgerRow[] = entries.map((entry) => ({
    id: entry.entryId,
    dateTime: entry.occurredAt,
    when: shortInstant(entry.occurredAt, locale, zone),
    order: shortId(entry.orderId),
    orderTitle: entry.orderId,
    kind: t(`kind.${entry.kind}`),
    kindTone: TONE[entry.kind],
    amount: `${entry.direction === 'debit' ? '−' : ''}${money(entry.amount)}`,
  }));

  return (
    <div className="flex flex-col gap-4">
      <p className="text-fg-muted">{t('intro')}</p>
      {payouts === undefined ? (
        <>
          <LedgerTotals items={totalItems(totals, t, money)} />
          <DisputedOrders disputes={disputes} supportEmail={supportEmail} />
        </>
      ) : (
        <PayoutSections
          initial={payouts}
          currency={currency}
          balance={totals.balance}
          disputes={disputes}
          accountId={accountId}
          marketId={marketId}
        >
          <LedgerTotals items={totalItems(totals, t, money)} />
          <DisputedOrders disputes={disputes} supportEmail={supportEmail} />
        </PayoutSections>
      )}
      {/* An empty ledger is its own region: the empty state's heading stands for it. */}
      {rows.length === 0 ? null : <h2 className="text-lg font-semibold">{t('ledger')}</h2>}
      {rows.length === 0 ? (
        <EmptyState icon="receipt" title={t('empty-state.title')} body={t('empty-state.body')} />
      ) : (
        <LedgerTable
          rows={rows}
          labels={{
            caption: t('ledger'),
            when: t('col.when'),
            order: t('col.order'),
            kind: t('col.kind'),
            amount: t('col.amount'),
          }}
        />
      )}
      {failed ? <Banner tone="critical">{t('more-failed')}</Banner> : null}
      {cursor === null ? null : (
        <div>
          <Button variant="secondary" onClick={() => void more()} loading={loading}>
            {t('more')}
          </Button>
        </div>
      )}
    </div>
  );
}
