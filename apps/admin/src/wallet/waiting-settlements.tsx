'use client';

import {
  Banner,
  ConfirmAction,
  DataList,
  EmptyState,
  LoadError,
  Select,
  SuperTable,
  toast,
  type MenuItem,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { TimeCell } from '../sales/cells.tsx';
import { shortId } from '../shared/short-id.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { walletProblemOf } from './errors.ts';
import { wordFor } from './labels.ts';
import { formatMinor } from './money.ts';
import {
  SETTLEMENT_REJECT_REASONS,
  TAKE_BACK_REJECT_REASONS,
  type CreditSettlement,
  type WaitingSettlement,
  type WaitingSettlements,
} from './types.ts';

type Decision = 'approve' | 'reject';
type Ask = { readonly kind: Decision; readonly row: WaitingSettlement };

const totalOf = (row: CreditSettlement): string =>
  (BigInt(row.promo) + BigInt(row.refund)).toString();
/** How a row names its customer: the name, else the email, else the short id. */
const customerOf = (row: WaitingSettlement): string =>
  row.customerName ?? row.customerEmail ?? shortId(row.customerAccountId);

/**
 * The settlements that wait for a second admin, the oldest first, with Approve and Reject in the
 * row menu. Nothing is edited in place: after each decision, and after a refusal that may mean the
 * row is out of date, the rows are read again.
 */
export function WaitingSettlementsList({
  csrfToken,
  zone,
  canOpenCustomers,
}: {
  readonly csrfToken: string;
  /** The IANA zone of the times (ADR-0005). */
  readonly zone: string;
  /** `customers.customers.view`: the names link to the customer. */
  readonly canOpenCustomers: boolean;
}) {
  const t = useTranslations('wallet');
  const ts = useTranslations('wallet.settlements');
  const tl = useTranslations('wallet.list');
  const locale = useLocale();
  const [answer, setAnswer] = useState<WaitingSettlements | null>(null);
  const [failed, setFailed] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    const result = await callApi<WaitingSettlements>('GET', 'wallet/admin/settlements/waiting');
    if (ticket !== latest.current) return;
    if (result.ok) {
      setFailed(false);
      setAnswer(result.body);
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else {
      // Rows that may be out of date are not offered for a decision about money.
      setAnswer(null);
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // After a decision or a refusal the focus goes to the list: the row that opened the dialog may be
  // gone once the rows are read again. One task later than the dialog, which gives the focus back to
  // its opener in a timeout of its own.
  const focusTop = useRef(false);
  useEffect(() => {
    if (ask !== null || !focusTop.current) return;
    const timer = setTimeout(() => {
      focusTop.current = false;
      top.current?.focus();
    }, 0);
    return () => clearTimeout(timer);
  }, [ask]);
  const money = (minor: string, row: CreditSettlement) => formatMinor(minor, row.currency, locale);

  const columns: readonly SuperColumn<WaitingSettlement>[] = [
    {
      id: 'customer',
      header: tl('col.customer'),
      primary: true,
      cell: (row) => (
        <span className="flex flex-col wrap-anywhere lg:min-w-48">
          {canOpenCustomers ? (
            <a
              className="font-semibold text-link underline"
              href={`/customers/${encodeURIComponent(row.customerAccountId)}`}
              title={row.customerAccountId}
            >
              <bdi>{customerOf(row)}</bdi>
            </a>
          ) : (
            <span className="font-semibold" title={row.customerAccountId}>
              <bdi>{customerOf(row)}</bdi>
            </span>
          )}
          {row.customerName === null || row.customerEmail === null ? null : (
            <span className="text-sm font-normal text-fg-muted">
              <bdi>{row.customerEmail}</bdi>
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'type',
      header: ts('col.type'),
      cell: (row) => (
        <span className="flex flex-col lg:min-w-36">
          <span>{ts(`type.${row.kind}`)}</span>
          {row.takeBackReason === null ? null : (
            <span className="text-sm text-fg-muted">
              {wordFor(t, 'take-back.reason', row.takeBackReason)}
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'total',
      header: ts('col.total'),
      numeric: true,
      cell: (row) => <span className="font-medium tabular-nums">{money(totalOf(row), row)}</span>,
    },
    {
      id: 'refund',
      header: ts('col.refund'),
      cell: (row) =>
        row.refundOutcome === null ? (
          tl('none')
        ) : (
          <span className="flex flex-col wrap-anywhere lg:min-w-56">
            <span>{ts(`outcome.${row.refundOutcome}`, { amount: money(row.refund, row) })}</span>
            {row.paymentReference === null ? null : (
              <bdi className="text-sm text-fg-muted">{row.paymentReference}</bdi>
            )}
          </span>
        ),
    },
    {
      id: 'ticket',
      header: ts('col.ticket'),
      cell: (row) =>
        row.ticketRef === null ? tl('none') : <bdi className="wrap-anywhere">{row.ticketRef}</bdi>,
    },
    {
      id: 'requested',
      header: tl('col.requested'),
      skeleton: 'date',
      cell: (row) => (
        <span className="flex flex-col">
          <span title={row.requestedBy}>
            {row.own ? tl('you') : <bdi>{row.requestedByName ?? shortId(row.requestedBy)}</bdi>}
          </span>
          <span className="text-sm text-fg-muted">
            <TimeCell at={row.requestedAt} zone={zone} />
          </span>
        </span>
      ),
    },
    {
      id: 'expires',
      header: ts('col.expires'),
      skeleton: 'date',
      cell: (row) => <TimeCell at={row.expiresAt} zone={zone} empty={tl('none')} />,
    },
  ];

  const actions = (row: WaitingSettlement): readonly MenuItem[] =>
    row.canDecide
      ? (['approve', 'reject'] as const).map((kind) => ({
          id: kind,
          label: tl(`actions.${kind}`),
          onSelect: () => {
            setNotice(null);
            setAsk({ kind, row });
          },
        }))
      : [];

  const refused = notice === null ? null : <Banner tone="critical">{t(`error.${notice}`)}</Banner>;
  if (failed) {
    return (
      <div ref={top} tabIndex={-1} className="flex flex-col gap-4 outline-none">
        {refused}
        <LoadError
          className="flex flex-col items-start gap-3"
          message={t('load-failed')}
          retryLabel={t('retry')}
          onRetry={() => {
            setFailed(false);
            void load();
          }}
        />
      </div>
    );
  }
  const rows = answer?.entries ?? [];
  return (
    <div ref={top} tabIndex={-1} className="flex flex-col gap-4 outline-none">
      {refused}
      {rows.length === 0 ? null : <p>{ts('intro')}</p>}
      {rows.some((row) => row.own) ? <Banner tone="info">{ts('own')}</Banner> : null}
      {rows.some((row) => !row.own && !row.canDecide) ? (
        <Banner tone="info">{ts('view-only')}</Banner>
      ) : null}
      {rows.length > 0 && answer?.names === 'unavailable' ? (
        <p className="text-sm text-fg-muted">{tl('search.unavailable')}</p>
      ) : null}
      <SuperTable<WaitingSettlement>
        caption={ts('title')}
        rows={rows}
        rowId={(row) => row.id}
        rowName={(row) =>
          ts(`row-name.${row.kind}`, {
            customer: customerOf(row),
            amount: money(totalOf(row), row),
          })
        }
        columns={columns}
        actions={{
          header: tl('col.actions'),
          label: (name) => tl('actions.for', { name }),
          items: actions,
        }}
        empty={<EmptyState size="compact" icon="inbox" title={ts('empty')} />}
        {...(answer === null ? { skeletonRows: 3 } : {})}
        minWidthClass="lg:min-w-300"
      />
      {answer?.more === true ? <p className="text-sm text-fg-muted">{ts('more')}</p> : null}
      {ask === null ? null : (
        <DecideDialog
          key={`${ask.kind}-${ask.row.id}`}
          ask={ask}
          canOpenCustomers={canOpenCustomers}
          csrfToken={csrfToken}
          onClose={() => setAsk(null)}
          onDone={() => {
            setAsk(null);
            toast.success(
              ask.row.kind === 'take-back'
                ? ts(`take-back.notice.${ask.kind}`, { amount: money(totalOf(ask.row), ask.row) })
                : ts(`notice.${ask.kind}`),
            );
            focusTop.current = true;
            void load();
          }}
          onFailed={(key) => {
            setAsk(null);
            setNotice(key);
            focusTop.current = true;
            void load();
          }}
        />
      )}
    </div>
  );
}

/**
 * Approve (level 3: the typed id, then a code given for this very settlement) and Reject (a reason,
 * and a code too). Approve shows everything the second admin has to check: this is the only check
 * of a payment made outside the platform.
 */
function DecideDialog({
  canOpenCustomers,
  ask: { kind, row },
  csrfToken,
  onClose,
  onDone,
  onFailed,
}: {
  readonly canOpenCustomers: boolean;
  readonly ask: Ask;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
  /** `key` is the message under `wallet.error`. */
  readonly onFailed: (key: string) => void;
}) {
  const t = useTranslations('wallet');
  const ts = useTranslations('wallet.settlements');
  const tl = useTranslations('wallet.list');
  const locale = useLocale();
  const guarded = useGuardedCall();
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const takeBack = row.kind === 'take-back';
  // Cashback or an invite reward: it has no request in Store credit to look up.
  const ofPromotion = takeBack && row.creditRequestId === null;

  async function decide() {
    if (busy.current || (kind === 'reject' && reason === '')) return;
    busy.current = true;
    setPending(true);
    const result = await guarded<CreditSettlement>(
      'POST',
      `wallet/admin/settlements/${encodeURIComponent(row.id)}/${kind}`,
      // An approval says what the admin read: the API refuses one for the other kind.
      kind === 'reject' ? { reasonCode: reason } : { kind: row.kind },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) onDone();
    // A cancelled code leaves the dialog exactly as it was.
    else if (isStepUpCancelled(result)) return;
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    else onFailed(walletProblemOf(result.failure, takeBack ? 'take-back-decide' : 'settle-decide'));
  }

  const money = (minor: string) => formatMinor(minor, row.currency, locale);
  const reference = shortId(row.id);
  const amount = money(totalOf(row));
  // The whole id when this admin may see neither name nor email: money is never decided on a part
  // of an id.
  const customer =
    row.customerName !== null && row.customerEmail !== null
      ? tl('customer-with-email', { name: row.customerName, email: row.customerEmail })
      : (row.customerName ??
        row.customerEmail ??
        tl('customer-by-id', { id: row.customerAccountId }));

  if (kind === 'reject') {
    return (
      <ConfirmAction
        open
        level={2}
        title={ts(takeBack ? 'take-back.reject.title' : 'reject.title', { amount, customer })}
        body={
          <div className="flex flex-col gap-4">
            <p>{ts('reject.body')}</p>
            {row.refundOutcome === 'paid-back' ? (
              <Banner tone="attention">{ts('reject.paid-back')}</Banner>
            ) : null}
            <Select
              label={tl('reject.reason')}
              name="reasonCode"
              placeholder={tl('reject.reason-placeholder')}
              value={reason}
              disabled={pending}
              options={(takeBack ? TAKE_BACK_REJECT_REASONS : SETTLEMENT_REJECT_REASONS).map(
                (code) => ({
                  value: code,
                  label: ts(`reject-reason.${code}`),
                }),
              )}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        }
        rowName={reference}
        stepUpNote={ts('approve.step-up-note')}
        confirmLabel={ts(takeBack ? 'take-back.reject.confirm' : 'reject.confirm')}
        cancelLabel={t('cancel')}
        pending={pending}
        confirmDisabled={reason === ''}
        onConfirm={() => void decide()}
        onCancel={onClose}
      />
    );
  }
  return (
    <ConfirmAction
      open
      level={3}
      title={ts(takeBack ? 'take-back.approve.title' : 'approve.title', { amount, customer })}
      body={
        <div className="flex flex-col gap-4">
          <p>{ts(takeBack ? 'take-back.approve.body' : 'approve.body')}</p>
          <DataList
            missing={tl('none')}
            rows={[
              {
                label: tl('col.requested-by'),
                value: <bdi>{row.requestedByName ?? shortId(row.requestedBy)}</bdi>,
              },
              {
                label: ts('col.ticket'),
                value: row.ticketRef === null ? null : <bdi>{row.ticketRef}</bdi>,
              },
              ...(takeBack
                ? [
                    {
                      label: ts(
                        ofPromotion ? 'take-back.promotion-credit-id' : 'take-back.credit-id',
                      ),
                      value: (
                        <bdi className="wrap-anywhere">
                          {row.creditRequestId ?? row.grantJournalId}
                        </bdi>
                      ),
                    },
                    {
                      label: t('credit.reason-label'),
                      value: wordFor(t, 'take-back.reason', row.takeBackReason),
                    },
                    ...(row.credit === null
                      ? []
                      : [
                          { label: t('take-back.given'), value: money(row.credit.given) },
                          ...(row.credit.takenBack === '0'
                            ? []
                            : [
                                {
                                  label: t('take-back.taken-before'),
                                  value: money(row.credit.takenBack),
                                },
                              ]),
                          { label: t('take-back.left'), value: money(row.credit.left) },
                        ]),
                  ]
                : [{ label: t('settle.promo'), value: money(row.promo) }]),
              ...(row.refundOutcome === null
                ? []
                : [
                    {
                      label: t('settle.refund'),
                      value: ts(`outcome.${row.refundOutcome}`, { amount: money(row.refund) }),
                    },
                  ]),
              ...(row.paymentReference === null
                ? []
                : [
                    {
                      label: t('settle.reference.label'),
                      value: <bdi className="wrap-anywhere">{row.paymentReference}</bdi>,
                    },
                  ]),
              {
                label: tl('details.approval-reason'),
                value:
                  row.approvalReason === null
                    ? null
                    : wordFor(
                        ts,
                        takeBack ? 'take-back.approval-reason' : 'approval-reason',
                        row.approvalReason,
                      ),
              },
            ]}
          />
          <p>
            {ts(
              takeBack
                ? ofPromotion
                  ? 'take-back.approve.check-promotion'
                  : 'take-back.approve.check'
                : row.refundOutcome === null
                  ? 'approve.check'
                  : `approve.check-${row.refundOutcome}`,
              { amount: money(row.refund) },
            )}
          </p>
          {ofPromotion && canOpenCustomers ? (
            <p>
              <a
                className="font-medium text-link underline"
                href={`/customers/${encodeURIComponent(row.customerAccountId)}?tab=money`}
              >
                {ts('take-back.open-customer')}
              </a>
            </p>
          ) : null}
        </div>
      }
      rowName={reference}
      typeLabel={ts(takeBack ? 'take-back.approve.type-to-confirm' : 'approve.type-to-confirm', {
        id: reference,
      })}
      stepUpNote={ts('approve.step-up-note')}
      confirmLabel={ts(takeBack ? 'take-back.approve.confirm' : 'approve.confirm')}
      cancelLabel={t('cancel')}
      pending={pending}
      onConfirm={() => void decide()}
      onCancel={onClose}
    />
  );
}
