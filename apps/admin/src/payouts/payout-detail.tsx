'use client';

import {
  BackLink,
  Banner,
  Button,
  Card,
  CARD_TABLE,
  DataList,
  type DataListRow,
  PageHeader,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { OrderName } from '../sales/order-name.tsx';
import { shortInstantInZone } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { formatMinor } from '../wallet/money.ts';
import { ApproveDialog } from './approve-dialog.tsx';
import { LateTransferNotice } from './late-transfer-notice.tsx';
import { outcomeKeyOf } from './outcome.ts';
import { PayoutHistory } from './payout-history.tsx';
import { PayoutParts } from './payout-parts.tsx';
import { StateBadge } from './state-badge.tsx';
import {
  ABOVE_LIMIT_REASONS,
  approvalAmountOf,
  type PayoutDetail,
  type PayoutMoney,
} from './types.ts';

/**
 * One payout for an admin: the summary, the account and the limits an approver needs, the
 * approval and the seller orders taken. The payout is read by the page server; an approval reads
 * it again from the relay, and nothing on screen is guessed.
 */
export function PayoutDetailView({
  initial,
  zone,
  canApprove,
  canOpenOrders,
  canOpenSellers,
  accountId,
  csrfToken,
}: {
  readonly initial: PayoutDetail;
  readonly zone: string;
  /** The session holds commission-payouts.payout.approve (the API decides again). */
  readonly canApprove: boolean;
  /** The session holds ordering.order.view: the orders are links. */
  readonly canOpenOrders: boolean;
  /** The session holds sellers.seller.view: the store is a link. */
  readonly canOpenSellers: boolean;
  readonly accountId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('payouts');
  const locale = useLocale();
  const [detail, setDetail] = useState(initial);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<'approved' | 'stale' | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (notice !== null) noticeRef.current?.focus();
  }, [notice]);

  const money = (value: PayoutMoney) => formatMinor(value.amountMinor, value.currency, locale);
  const when = (iso: string) => shortInstantInZone(iso, locale, zone);
  const name = detail.storeName ?? t('unnamed', { id: shortId(detail.sellerId) });
  const waiting = detail.state === 'awaiting-approval';

  async function refresh(): Promise<boolean> {
    const result = await callApi<PayoutDetail>(
      'GET',
      `commission-payouts/admin/payouts/${encodeURIComponent(detail.payoutId)}`,
    );
    if (result.ok) {
      setDetail(result.body);
      return true;
    }
    if (result.failure.status === 401) window.location.assign('/session-ended');
    return false;
  }

  function approved() {
    setOpen(false);
    void refresh().then((ok) => setNotice(ok ? 'approved' : 'stale'));
  }

  const adminName = (id: string, known: string | null) =>
    id === accountId ? t('you') : (known ?? t('another-admin', { id: shortId(id) }));
  const outcomeKey = detail.outcomeCode === null ? null : outcomeKeyOf(detail.outcomeCode);
  const outcome =
    detail.outcomeCode === null
      ? null
      : detail.lateTransfer !== null
        ? t('late.outcome')
        : outcomeKey === null
          ? t('outcome.refused', { code: detail.outcomeCode })
          : t(`outcome.${outcomeKey}`);
  const { split } = detail;
  const aboveLimitReason = ABOVE_LIMIT_REASONS.find(
    (code) =>
      code === detail.parts.find((part) => part.payoutId === detail.payoutId)?.aboveLimitReason,
  );

  const summary: DataListRow[] = [
    {
      label: t('summary.seller'),
      value: canOpenSellers ? (
        <a className="font-medium text-link underline" href={`/sellers/${detail.sellerId}`}>
          <bdi>{name}</bdi>
        </a>
      ) : (
        <bdi>{name}</bdi>
      ),
    },
    { label: t('summary.state'), value: <StateBadge state={detail.state} /> },
    { label: t('summary.gross'), value: money(detail.gross) },
    { label: t('summary.netted'), value: money(detail.netted) },
    { label: t('summary.transfer'), value: money(detail.transfer) },
    ...(split === null
      ? []
      : [
          {
            label: t('summary.part'),
            value: t('parts.of-total', {
              no: split.partNo,
              count: split.partCount,
              total: money(split.total),
            }),
          },
        ]),
    {
      label: t('summary.approval'),
      value:
        detail.approvalMode === 'AUTO' || detail.approvalReason === null
          ? t('why.auto')
          : t(`why.${detail.approvalReason}`),
    },
    { label: t('summary.slot'), value: when(detail.slotAt) },
    { label: t('summary.created'), value: when(detail.createdAt) },
    { label: t('summary.changed'), value: when(detail.stateChangedAt) },
    { label: t('summary.outcome'), value: outcome },
  ];

  const limits = detail.limits;
  const account: DataListRow[] = [
    { label: t('account.readiness'), value: t(`account.${detail.accountReadiness}`) },
    {
      label: t('account.bank-changed'),
      value:
        detail.lastBankChangeAt !== null
          ? when(detail.lastBankChangeAt)
          : t(
              detail.bankChangeKnown ? 'account.bank-changed-none' : 'account.bank-changed-unknown',
            ),
    },
    ...(limits === null
      ? []
      : [
          { label: t('account.per-transfer'), value: money(limits.perTransfer) },
          {
            label: t('account.today'),
            value: t('account.today-value', {
              total: money(limits.todayTotal),
              level: money(limits.dailyAlertLevel),
            }),
          },
        ]),
  ];

  const approval = detail.approval;
  return (
    <div className="flex flex-col gap-4">
      <BackLink href="/payouts" label={t('title')} />
      <PageHeader
        title={t('detail.title', { id: shortId(detail.payoutId) })}
        badges={<StateBadge state={detail.state} />}
      />
      {notice === null ? null : (
        <div ref={noticeRef} tabIndex={-1}>
          <Banner tone={notice === 'approved' ? 'success' : 'attention'}>
            {t(
              notice === 'stale'
                ? 'approve.done-stale'
                : split === null
                  ? 'approve.done'
                  : 'approve.done-parts',
            )}
          </Banner>
        </div>
      )}
      {limits?.overDailyAlertLevel === true && waiting ? (
        <Banner tone="attention">{t('approve.over-level')}</Banner>
      ) : null}
      {detail.lateTransfer === null ? null : (
        <LateTransferNotice late={detail.lateTransfer} zone={zone} />
      )}
      <Card title={t('summary.title')}>
        <DataList missing="-" rows={summary} />
        {waiting && canApprove ? (
          <div>
            <Button
              onClick={() => {
                setNotice(null);
                setOpen(true);
              }}
            >
              {t('approve-action', { amount: money(approvalAmountOf(detail)) })}
            </Button>
          </div>
        ) : null}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('account.title')}>
          <DataList missing="-" rows={account} />
        </Card>
        <Card title={t('approval.title')}>
          {approval === null ? (
            <p className="text-fg-muted">
              {t(
                waiting
                  ? 'approval.waiting'
                  : detail.state === 'queued'
                    ? 'approval.queued'
                    : 'approval.none',
              )}
            </p>
          ) : (
            <DataList
              missing="-"
              rows={[
                {
                  label: t('approval.by'),
                  value: (
                    <bdi title={approval.approvedBy}>
                      {adminName(approval.approvedBy, approval.approvedByName)}
                    </bdi>
                  ),
                },
                { label: t('approval.at'), value: when(approval.approvedAt) },
                ...(split === null
                  ? []
                  : [{ label: t('approval.total'), value: money(split.total) }]),
                {
                  label: t(split === null ? 'approval.amount' : 'approval.amount-part'),
                  value: money(approval.approvedTransfer),
                },
                ...(aboveLimitReason === undefined
                  ? []
                  : [
                      {
                        label: t('approval.above-limit-reason'),
                        value: t(`approve.reason.${aboveLimitReason}`),
                      },
                    ]),
              ]}
            />
          )}
          {detail.state === 'approved' ? (
            <p className="text-sm text-fg-muted">{t('approval.lasts')}</p>
          ) : null}
        </Card>
      </div>
      {detail.parts.length === 0 ? null : (
        <Card title={t('parts.title')}>
          <p className="text-sm text-fg-muted">{t('parts.note')}</p>
          <PayoutParts parts={detail.parts} currentId={detail.payoutId} />
        </Card>
      )}
      <Card title={t('history.title')}>
        <PayoutHistory steps={detail.history} zone={zone} adminName={adminName} outcome={outcome} />
      </Card>
      <Card title={t('items.title')}>
        <p className="text-sm text-fg-muted">{t('items.note')}</p>
        {detail.items.length === 0 ? (
          <p className="text-fg-muted">{t('items.none')}</p>
        ) : (
          <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
            <table className={CARD_TABLE.table}>
              <caption className="sr-only">{t('items.title')}</caption>
              <thead className={CARD_TABLE.head}>
                <tr>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium">
                    {t('items.col.order')}
                  </th>
                  <th
                    scope="col"
                    className="whitespace-nowrap px-4 py-3 text-end rtl:text-start font-medium"
                  >
                    {t('items.col.share')}
                  </th>
                </tr>
              </thead>
              <tbody className={CARD_TABLE.body}>
                {detail.items.map((item) => (
                  <tr key={item.sellerOrderId} className={CARD_TABLE.row}>
                    <td className={CARD_TABLE.cell}>
                      <OrderName
                        id={item.sellerOrderId}
                        reference={item.reference}
                        fallback={t('items.order', { id: shortId(item.sellerOrderId) })}
                        href={
                          canOpenOrders && item.orderId !== null
                            ? `/orders/${encodeURIComponent(item.orderId)}`
                            : undefined
                        }
                      />
                    </td>
                    <td
                      className={`${CARD_TABLE.labelled} font-medium tabular-nums lg:text-end lg:rtl:text-start`}
                      data-label={t('items.col.share')}
                    >
                      <span>{money(item.amount)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <ApproveDialog
        payoutId={open ? detail.payoutId : null}
        csrfToken={csrfToken}
        zone={zone}
        onClose={() => setOpen(false)}
        onApproved={approved}
        onStale={() => void refresh()}
      />
    </div>
  );
}
