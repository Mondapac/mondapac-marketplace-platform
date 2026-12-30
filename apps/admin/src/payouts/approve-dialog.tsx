'use client';

import {
  Banner,
  Button,
  DataList,
  Dialog,
  LoadError,
  Select,
  SkeletonRows,
  TextField,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { formatMinor } from '../wallet/money.ts';
import { approveProblemOf, STALE_PROBLEMS } from './errors.ts';
import { PayoutParts } from './payout-parts.tsx';
import {
  ABOVE_LIMIT_REASONS,
  approvalAmountOf,
  type Approved,
  type PayoutDetail,
  type PayoutMoney,
  isGivenBack,
  givenBack,
} from './types.ts';

type Load = { readonly kind: 'loading' } | { readonly kind: 'failed' } | { readonly kind: 'ok' };

/**
 * Approves one payout that waits for an admin. The payout is read when the dialog opens, so the
 * admin approves what is on screen: the primary button carries the exact transfer amount and the
 * same amount is echoed to the server, which refuses a different one. Approving is a money action
 * of level 3: the admin types the payout's reference before the red button works. No code is
 * asked for here: the guarded call opens the shared step-up dialog, and a cancelled code leaves
 * this one as it was. Focus starts on Cancel. When the payout cannot be approved (account not ready,
 * no longer waiting) the reason is shown and there is no approve button.
 *
 * A payout above the limit per transfer is sent in parts: the dialog lists them, and the one
 * approval, on part 1, is for their total. A part that is one seller order above the limit goes
 * only with a reason, which is sent with the approval.
 */
export function ApproveDialog({
  payoutId,
  csrfToken,
  zone,
  onClose,
  onApproved,
  onStale,
}: {
  readonly payoutId: string | null;
  readonly csrfToken: string;
  readonly zone: string;
  readonly onClose: () => void;
  readonly onApproved: (approved: Approved) => void;
  /** The payout changed under the admin: the screen behind reads its data again. */
  readonly onStale: () => void;
}) {
  const t = useTranslations('payouts.approve');
  const locale = useLocale();
  const guarded = useGuardedCall();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [detail, setDetail] = useState<PayoutDetail | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const busy = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const ticket = useRef(0);

  const read = useCallback(async (id: string) => {
    const mine = ++ticket.current;
    setLoad({ kind: 'loading' });
    const result = await callApi<PayoutDetail>(
      'GET',
      `commission-payouts/admin/payouts/${encodeURIComponent(id)}`,
    );
    if (mine !== ticket.current) return;
    if (result.ok) {
      setDetail(result.body);
      setLoad({ kind: 'ok' });
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setLoad({ kind: 'failed' });
  }, []);

  // Every opening starts clean and reads the payout again.
  useEffect(() => {
    if (payoutId === null) return;
    setDetail(null);
    setProblem(null);
    setPending(false);
    setTyped('');
    setReason('');
    void read(payoutId);
  }, [payoutId, read]);

  const money = (value: { amountMinor: string; currency: string }) =>
    formatMinor(value.amountMinor, value.currency, locale);
  const when = (iso: string) => shortInstantInZone(iso, locale, zone);

  const waiting = detail !== null && detail.state === 'awaiting-approval';
  const notReady = detail?.accountReadiness === 'not-ready';
  const parts = detail?.parts ?? [];
  // A split is within the limit it was planned with; a single transfer above it is planned again.
  const aboveLimit = detail?.split === null && detail.limits?.transferAboveLimit === true;
  const partsAbove = parts.filter((part) => part.aboveLimit);
  const needsReason = partsAbove.length > 0;
  const stopped = problem !== null && STALE_PROBLEMS.includes(problem);
  const canApprove = detail !== null && waiting && !notReady && !aboveLimit && !stopped;
  const reference = detail === null ? '' : shortId(detail.payoutId);
  const confirmed =
    reference !== '' && typed.trim() === reference && (!needsReason || reason !== '');

  async function approve() {
    if (detail === null || busy.current || !canApprove || !confirmed) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await guarded<Approved>(
      'POST',
      `commission-payouts/admin/payouts/${encodeURIComponent(detail.payoutId)}/approve`,
      {
        amountMinor: approvalAmountOf(detail).amountMinor,
        ...(needsReason ? { aboveLimitReason: reason } : {}),
      },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      onApproved(result.body);
      return;
    }
    // A cancelled code leaves the dialog exactly as it was.
    if (isStepUpCancelled(result)) return;
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const key = approveProblemOf(result.failure);
    setProblem(key);
    if (STALE_PROBLEMS.includes(key)) onStale();
  }

  const keptOrGivenBack = (netted: PayoutMoney) =>
    isGivenBack(netted.amountMinor)
      ? { label: t('given-back'), value: money(givenBack(netted)) }
      : { label: t('netted'), value: money(netted) };
  const nettedOfParts: PayoutMoney = {
    amountMinor: (detail?.parts ?? [])
      .reduce((sum, { netted }) => sum + BigInt(netted.amountMinor), 0n)
      .toString(),
    currency: detail?.transfer.currency ?? '',
  };
  const rows =
    detail === null
      ? []
      : [
          { label: t('seller'), value: detail.storeName ?? t('unnamed') },
          {
            label: t('why'),
            value: detail.approvalReason === null ? null : t(`why-${detail.approvalReason}`),
          },
          {
            label: t('account'),
            value: t(`account-${detail.accountReadiness}`),
          },
          {
            label: t('bank-changed'),
            value:
              detail.lastBankChangeAt !== null
                ? when(detail.lastBankChangeAt)
                : t(detail.bankChangeKnown ? 'bank-changed-none' : 'bank-changed-unknown'),
          },
          ...(detail.split === null
            ? [
                { label: t('gross'), value: money(detail.gross) },
                keptOrGivenBack(detail.netted),
                { label: t('transfer'), value: money(detail.transfer) },
              ]
            : [
                // What is kept back is in part 1; what is given back can take several parts.
                ...(nettedOfParts.amountMinor === '0' ? [] : [keptOrGivenBack(nettedOfParts)]),
                {
                  label: t('total'),
                  value: t('total-value', {
                    total: money(detail.split.total),
                    count: detail.split.partCount,
                  }),
                },
              ]),
          ...(detail.limits === null
            ? []
            : [
                { label: t('limit'), value: money(detail.limits.perTransfer) },
                {
                  label: t('today'),
                  value: t('today-value', {
                    total: money(detail.limits.todayTotal),
                    level: money(detail.limits.dailyAlertLevel),
                  }),
                },
              ]),
        ];

  return (
    <Dialog
      open={payoutId !== null}
      title={
        detail === null
          ? t('title')
          : t(canApprove ? 'title-named' : 'title-blocked', {
              id: reference,
              store: detail.storeName ?? t('unnamed'),
            })
      }
      initialFocus={cancel}
      onClose={() => {
        if (!busy.current) onClose();
      }}
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={onClose} disabled={pending}>
            {stopped || (detail !== null && !canApprove) ? t('close') : t('cancel')}
          </Button>
          {canApprove && detail !== null ? (
            <Button
              variant="destructive-solid"
              loading={pending}
              disabled={!confirmed && !pending}
              onClick={() => void approve()}
            >
              {t('action', { amount: money(approvalAmountOf(detail)) })}
            </Button>
          ) : null}
        </>
      }
    >
      {load.kind === 'loading' ? <SkeletonRows label={t('loading')} rows={4} /> : null}
      {load.kind === 'failed' ? (
        <LoadError
          className="flex flex-col items-start gap-3"
          message={t('load-failed')}
          retryLabel={t('retry')}
          onRetry={() => payoutId !== null && void read(payoutId)}
        />
      ) : null}
      {load.kind === 'ok' && detail !== null ? (
        <div className="flex flex-col gap-4">
          <p>{t(detail.split === null ? 'intro' : 'intro-parts')}</p>
          {problem === null ? null : <Banner tone="critical">{t(`error.${problem}`)}</Banner>}
          {!waiting && problem === null ? (
            <Banner tone="attention">
              {t(detail.state === 'queued' ? 'queued' : 'error.not-awaiting')}
            </Banner>
          ) : null}
          {waiting && notReady ? <Banner tone="attention">{t('not-ready')}</Banner> : null}
          {waiting && aboveLimit && detail.limits !== null ? (
            <Banner tone="attention">
              {t('above-limit', { limit: money(detail.limits.perTransfer) })}
            </Banner>
          ) : null}
          {waiting && detail.limits?.overDailyAlertLevel === true ? (
            <Banner tone="attention">{t('over-level')}</Banner>
          ) : null}
          <DataList missing="-" rows={rows} />
          {parts.length === 0 ? null : <PayoutParts parts={parts} />}
          {canApprove && needsReason && detail.limits !== null ? (
            <Banner tone="attention">
              {t('above-limit-parts', {
                count: partsAbove.length,
                limit: money(detail.limits.perTransfer),
              })}
            </Banner>
          ) : null}
          {canApprove && needsReason ? (
            <Select
              label={t('reason.label')}
              name="aboveLimitReason"
              value={reason}
              disabled={pending}
              help={t('reason.help')}
              options={[
                { value: '', label: t('reason.placeholder'), disabled: true },
                ...ABOVE_LIMIT_REASONS.map((code) => ({
                  value: code,
                  label: t(`reason.${code}`),
                })),
              ]}
              onChange={(event) => setReason(event.target.value)}
            />
          ) : null}
          {canApprove ? (
            <>
              <p className="text-sm text-fg-muted">{t('step-up-note')}</p>
              <TextField
                label={t('type-to-confirm', { id: reference })}
                help={
                  <span className="font-medium text-fg">
                    <bdi>{reference}</bdi>
                  </span>
                }
                value={typed}
                autoComplete="off"
                spellCheck={false}
                disabled={pending}
                onChange={(event) => setTyped(event.target.value)}
              />
            </>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}
