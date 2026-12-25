'use client';

import {
  Banner,
  Button,
  Card,
  Dialog,
  Select,
  SuperTable,
  toast,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { orderHref } from '../orders/order-href.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { formatMinor } from '../wallet/money.ts';
import { problemOf, useCouponCommand, type CouponProblem } from './coupon-commands.ts';
import {
  DECLINE_REASONS,
  type Apology,
  type PendingApologies,
  type PendingApology,
} from './types.ts';
import { useRead } from './use-options.ts';

type Command = 'approve' | 'decline';

/**
 * The apology coupons above a limit that wait for a second admin (plan R9), longest wait first, on
 * the Coupons page of an admin who may decide. Nothing shows while none waits. An admin sees their
 * own request without the buttons: somebody else decides it.
 */
export function PendingApologies({
  csrfToken,
  zone,
  canOpenCustomers,
  canOpenOrders,
  refreshKey,
  onDecided,
}: {
  readonly csrfToken: string;
  readonly zone: string;
  readonly canOpenCustomers: boolean;
  readonly canOpenOrders: boolean;
  /** Changes when an apology was given on the page: the list is read again. */
  readonly refreshKey: number;
  readonly onDecided: () => void;
}) {
  const t = useTranslations('coupons.pending');
  const tc = useTranslations('coupons');
  const tl = useTranslations('load');
  const locale = useLocale();
  const { read, retry } = useRead<PendingApologies>('promotions/admin/apology-coupons/pending');
  const [chosen, setChosen] = useState<{
    readonly command: Command;
    readonly apology: PendingApology;
  } | null>(null);
  useEffect(() => {
    if (refreshKey > 0) void retry();
  }, [refreshKey, retry]);

  if (read.state === 'failed') {
    return (
      <Banner tone="critical">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>{t('failed')}</span>
          <Button variant="secondary" onClick={() => void retry()}>
            {tl('retry')}
          </Button>
        </div>
      </Banner>
    );
  }
  if (read.state !== 'ready' || read.body.items.length === 0) return null;

  const { items, total } = read.body;
  const money = (one: Apology) => formatMinor(one.amountMinor, one.currency, locale);
  const link = (href: string, text: string) => (
    <a className="font-medium text-link underline" href={href}>
      {text}
    </a>
  );
  const columns: SuperColumn<PendingApology>[] = [
    {
      id: 'amount',
      header: t('col.amount'),
      primary: true,
      cell: (one) => (
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold tabular-nums">{money(one)}</span>
          {one.promotionName === null ? null : (
            <span className="text-sm wrap-anywhere text-fg-muted">{one.promotionName}</span>
          )}
        </span>
      ),
    },
    {
      id: 'why',
      header: t('col.why'),
      headClassName: 'min-w-44',
      cell: (one) => (
        <span className="flex min-w-0 flex-col">
          <span>{tc(`apology-reason.${one.reason}`)}</span>
          {one.note === null ? null : (
            <span className="text-sm wrap-anywhere text-fg-muted">{one.note}</span>
          )}
        </span>
      ),
    },
    {
      id: 'limit',
      header: t('col.limit'),
      cell: (one) => (one.overLimit === null ? '—' : t(`limit.${one.overLimit}`)),
    },
    {
      id: 'order',
      header: t('col.order'),
      cell: (one) => (
        <span className="flex flex-col items-start gap-1">
          {canOpenOrders
            ? link(orderHref(one.orderId), t('order', { id: shortId(one.orderId) }))
            : t('order', { id: shortId(one.orderId) })}
          {canOpenCustomers && one.customerAccountId !== null
            ? link(`/customers/${encodeURIComponent(one.customerAccountId)}`, t('customer'))
            : null}
        </span>
      ),
    },
    {
      id: 'asked',
      header: t('col.asked'),
      cell: (one) => (
        <span className="flex min-w-0 flex-col">
          <span className="wrap-anywhere">
            {one.isOwnRequest ? t('you') : (one.requestedByName ?? t('another-admin'))}
          </span>
          <span className="text-sm text-fg-muted">
            {shortInstantInZone(one.requestedAt, locale, zone, true)}
          </span>
        </span>
      ),
    },
    {
      id: 'decide',
      header: t('col.decide'),
      cell: (one) =>
        one.isOwnRequest ? (
          <span className="text-sm text-fg-muted">{t('own')}</span>
        ) : (
          <span className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              aria-label={t('approve-for', { amount: money(one), id: shortId(one.orderId) })}
              onClick={() => setChosen({ command: 'approve', apology: one })}
            >
              {t('approve')}
            </Button>
            <Button
              variant="secondary"
              aria-label={t('decline-for', { amount: money(one), id: shortId(one.orderId) })}
              onClick={() => setChosen({ command: 'decline', apology: one })}
            >
              {t('decline')}
            </Button>
          </span>
        ),
    },
  ];

  const close = (stale: boolean) => {
    setChosen(null);
    if (stale) void retry();
  };
  const done = (command: Command) => {
    setChosen(null);
    toast.success(t(`done.${command}`));
    void retry();
    onDecided();
  };
  return (
    <Card title={t('title', { count: total })}>
      <p className="text-fg-muted">{t('body')}</p>
      <SuperTable
        caption={t('title', { count: total })}
        rows={items}
        rowId={(one) => one.id}
        rowName={(one) => t('row-name', { amount: money(one), id: shortId(one.orderId) })}
        columns={columns}
      />
      {total > items.length ? (
        <p className="text-sm text-fg-muted">{t('more', { count: total - items.length })}</p>
      ) : null}
      {chosen === null ? null : (
        <DecideDialog
          command={chosen.command}
          apology={chosen.apology}
          amount={money(chosen.apology)}
          csrfToken={csrfToken}
          onClose={close}
          onDone={() => done(chosen.command)}
        />
      )}
    </Card>
  );
}

/** Somebody decided it meanwhile, or its promotion cannot be used any more: read the list again. */
const isStale = (problem: CouponProblem | null) => problem === 'decided' || problem === 'changed';

/** Approve (behind a fresh two-step code) or decline, which asks for the reason. */
function DecideDialog({
  command,
  apology,
  amount,
  csrfToken,
  onClose,
  onDone,
}: {
  readonly command: Command;
  readonly apology: PendingApology;
  readonly amount: string;
  readonly csrfToken: string;
  readonly onClose: (stale: boolean) => void;
  readonly onDone: () => void;
}) {
  const t = useTranslations('coupons');
  const td = useTranslations(`coupons.pending.${command}-dialog`);
  const { run, pending } = useCouponCommand(csrfToken);
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const [problem, setProblem] = useState<CouponProblem | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const declines = command === 'decline';

  async function decide() {
    if (declines && reason === '') {
      setMissing(true);
      return;
    }
    const answer = await run<Apology>(
      `promotions/admin/apology-coupons/${encodeURIComponent(apology.id)}/${command}`,
      declines ? { reason } : {},
    );
    if (answer.kind === 'done') onDone();
    else if (answer.kind === 'failed') setProblem(problemOf(answer.failure));
  }
  const close = () => (pending ? undefined : onClose(isStale(problem)));
  return (
    <Dialog
      open
      initialFocus={cancel}
      title={td('title', { amount })}
      onClose={close}
      actions={
        <>
          <Button ref={cancel} variant="secondary" disabled={pending} onClick={close}>
            {t('pending.cancel')}
          </Button>
          <Button
            variant={declines ? 'destructive-solid' : 'primary'}
            loading={pending}
            disabled={isStale(problem)}
            onClick={() => void decide()}
          >
            {td('action')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p>
          {td('body', {
            order: shortId(apology.orderId),
            admin: apology.requestedByName ?? t('pending.another-admin'),
            reason: t(`apology-reason.${apology.reason}`),
          })}
        </p>
        {apology.note === null ? null : (
          <p className="break-words">{t('pending.note', { note: apology.note })}</p>
        )}
        {declines ? (
          <Select
            label={td('reason')}
            placeholder={t('give.reason.choose')}
            value={reason}
            error={missing ? t('give.error.reason.value') : undefined}
            options={DECLINE_REASONS.map((value) => ({
              value,
              label: t(`decline-reason.${value}`),
            }))}
            onChange={(event) => {
              setReason(event.target.value);
              setMissing(false);
            }}
          />
        ) : null}
        {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
      </div>
    </Dialog>
  );
}
