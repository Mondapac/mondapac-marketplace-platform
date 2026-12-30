'use client';

import {
  BackLink,
  Badge,
  Card,
  DataList,
  FileDownloadButton,
  LinkButton,
  PageHeader,
  type DataListRow,
} from '@mondapac/ui';
import { ltr } from '@mondapac/ui/format';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { shortInstant } from '../../catalog/format.ts';
import { shortId } from '../../orders/status.ts';
import { formatMinor } from '../../price/money.ts';
import { resolveZone } from '../../price/zone-time.ts';
import { numberFormat } from '../../shared/intl.ts';
import { STATUS_TONE, statusOf, usePayoutNote } from '../list/payouts-table.tsx';
import type { ListPaging, OwnPayoutDetail, PayoutMoney } from '../payout-types.ts';
import { PayoutOrders } from './payout-orders.tsx';
import { isGivenBack, givenBack } from '../payout-types.ts';

/**
 * One payout of the seller: its state, what was kept and what is transferred, what each order gave
 * and the statement as a file. Read only; dates are on the store's clock.
 */
export function PayoutDetailView({
  payout,
  paging,
  accountId,
  marketId,
  csrfToken,
}: {
  readonly payout: OwnPayoutDetail;
  readonly paging: ListPaging;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('payouts');
  const locale = useLocale();
  const zone = resolveZone(useTimeZone());
  const noteOf = usePayoutNote();
  const money = (value: PayoutMoney) => formatMinor(value.amountMinor, value.currency, locale);
  /** What was kept lowers the transfer, so it has the minus of the totals below. */
  const kept = (value: PayoutMoney) =>
    value.amountMinor === '0' ? money(value) : ltr(`−${money(value)}`, locale);
  const status = statusOf(payout);
  const badge = (
    <Badge tone={STATUS_TONE[status] ?? 'neutral'}>
      {t(`history.status.${status}` as 'history.status.paid')}
    </Badge>
  );
  const note = noteOf(payout);
  const summary: DataListRow[] = [
    { label: t('detail.status'), value: badge },
    ...(note === null ? [] : [{ label: t('detail.details'), value: note }]),
    { label: t('detail.on'), value: shortInstant(payout.slotAt, locale, zone) },
    { label: t('detail.orders'), value: numberFormat(locale, {}).format(payout.orderCount) },
    { label: t('detail.earned'), value: money(payout.gross) },
    isGivenBack(payout.netted.amountMinor)
      ? { label: t('detail.given-back'), value: money(givenBack(payout.netted)) }
      : { label: t('detail.kept'), value: kept(payout.netted) },
    { label: t('detail.transfer'), value: money(payout.transfer) },
  ];
  const id = encodeURIComponent(payout.payoutId);
  return (
    <div className="flex flex-col gap-4">
      <BackLink href="/earnings" label={t('detail.back')} />
      <PageHeader
        title={t('detail.title', { id: shortId(payout.payoutId) })}
        badges={badge}
        actions={
          <>
            {payout.hasTaxInvoice ? (
              <LinkButton variant="secondary" href={`/earnings/payouts/${id}/invoice`}>
                {t('invoice.open')}
              </LinkButton>
            ) : null}
            <FileDownloadButton
              path={`commission-payouts/seller/payouts/${id}/statement`}
              name={`payout-statement-${shortId(payout.payoutId)}`}
              labels={{
                button: t('statement.button'),
                title: t('statement.title'),
                body: t('statement.body'),
                legend: t('statement.legend'),
                csv: t('statement.csv'),
                csvHelp: t('statement.csv-help'),
                xlsx: t('statement.xlsx'),
                xlsxHelp: t('statement.xlsx-help'),
                confirm: t('statement.confirm'),
                cancel: t('statement.cancel'),
                pending: t('statement.pending'),
                done: t('statement.done'),
                denied: t('statement.denied'),
                failed: t('statement.failed'),
              }}
            />
          </>
        }
      />
      <Card title={t('detail.summary')}>
        <DataList missing="-" rows={summary} />
      </Card>
      <Card title={t('orders.title')}>
        <PayoutOrders
          payoutId={payout.payoutId}
          currency={payout.gross.currency}
          paging={paging}
          zone={zone}
          accountId={accountId}
          marketId={marketId}
          csrfToken={csrfToken}
        />
      </Card>
    </div>
  );
}
