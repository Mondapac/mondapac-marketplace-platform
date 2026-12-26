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
import { DECLINE_REASONS, type GiveKind, type PendingCoupon } from './types.ts';
import { useRead } from './use-options.ts';

type Command = 'approve' | 'decline';

/** What the coupon is worth in all: an apology is for one order, a gift for every use of it. */
const worthOf = (one: PendingCoupon) => ('valueMinor' in one ? one.valueMinor : one.amountMinor);

/**
 * The coupons of one kind above a limit that wait for a second admin (plan R9), longest wait first,
 * on the Coupons page of an admin who may decide. Nothing shows while none waits. An admin sees their
 * own request without the buttons: somebody else decides it.
 */
export function PendingCoupons({
  kind,
  csrfToken,
  zone,
  canOpenCustomers,
  canOpenOrders,
  refreshKey,
  onDecided,
}: {
  readonly kind: GiveKind;
  readonly csrfToken: string;
  readonly zone: string;
  readonly canOpenCustomers: boolean;
  readonly canOpenOrders: boolean;
  /** Changes when a coupon was given on the page: the list is read again. */
  readonly refreshKey: number;
  readonly onDecided: () => void;
}) {
  const t = useTranslations('coupons.pending');
  /** What the two kinds say differently. */
  const tk = useTranslations(`coupons.pending.${kind}`);
  const tc = useTranslations('coupons');
  const tl = useTranslations('load');
  const locale = useLocale();
  const { read, retry } = useRead<{
    readonly items: readonly PendingCoupon[];
    readonly total: number;
  }>(`promotions/admin/${kind}-coupons/pending`);
  const [chosen, setChosen] = useState<{
    readonly command: Command;
    readonly coupon: PendingCoupon;
  } | null>(null);
  useEffect(() => {
    if (refreshKey > 0) void retry();
  }, [refreshKey, retry]);

  if (read.state === 'failed') {
    return (
      <Banner tone="critical">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>{tk('failed')}</span>
          <Button variant="secondary" onClick={() => void retry()}>
            {tl('retry')}
          </Button>
        </div>
      </Banner>
    );
  }
  if (read.state !== 'ready' || read.body.items.length === 0) return null;

  const { items, total } = read.body;
  const money = (one: PendingCoupon) => formatMinor(worthOf(one), one.currency, locale);
  const link = (href: string, text: string, label?: string) => (
    <a className="font-medium text-link underline" href={href} aria-label={label}>
      {text}
    </a>
  );
  /** Tells one that waits from the others, for a screen reader. */
  const namesOf = (one: PendingCoupon) => ({
    amount: money(one),
    id: 'orderId' in one ? shortId(one.orderId) : '',
    promotion: one.promotionName ?? '',
    admin: one.requestedByName ?? t('another-admin'),
  });
  const customerLink = (one: PendingCoupon) =>
    canOpenCustomers && one.customerAccountId !== null
      ? link(
          `/customers/${encodeURIComponent(one.customerAccountId)}`,
          t('customer'),
          t('customer-of', { row: tk('row-name', namesOf(one)) }),
        )
      : null;
  const columns: SuperColumn<PendingCoupon>[] = [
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
          {'maxUses' in one && one.maxUses > 1 ? (
            <span className="text-sm text-fg-muted">{t('uses', { count: one.maxUses })}</span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'why',
      header: tk('why'),
      headClassName: 'min-w-44',
      cell: (one) => (
        <span className="flex min-w-0 flex-col">
          {'reason' in one ? <span>{tc(`apology-reason.${one.reason}`)}</span> : null}
          {one.note === null ? null : (
            <span
              className={'reason' in one ? 'text-sm wrap-anywhere text-fg-muted' : 'wrap-anywhere'}
            >
              <bdi>{one.note}</bdi>
            </span>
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
      id: 'for',
      header: tk('for'),
      cell: (one) =>
        'orderId' in one ? (
          <span className="flex flex-col items-start gap-1">
            {canOpenOrders
              ? link(orderHref(one.orderId), t('order', { id: shortId(one.orderId) }))
              : t('order', { id: shortId(one.orderId) })}
            {customerLink(one)}
          </span>
        ) : (
          (customerLink(one) ?? t('one-customer'))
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
            {kind === 'gift' && !canOpenCustomers ? (
              // The API refuses it too: a gift names no order, so its customer is what there is to check.
              <span className="text-sm text-fg-muted">{t('needs-customers')}</span>
            ) : (
              <Button
                variant="secondary"
                aria-label={tk('approve-for', namesOf(one))}
                onClick={() => setChosen({ command: 'approve', coupon: one })}
              >
                {t('approve')}
              </Button>
            )}
            <Button
              variant="secondary"
              aria-label={tk('decline-for', namesOf(one))}
              onClick={() => setChosen({ command: 'decline', coupon: one })}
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
    <Card title={tk('title', { count: total })}>
      <p className="text-fg-muted">{tk('body')}</p>
      <SuperTable
        caption={tk('title', { count: total })}
        rows={items}
        rowId={(one) => one.id}
        rowName={(one) => tk('row-name', namesOf(one))}
        columns={columns}
      />
      {total > items.length ? (
        <p className="text-sm text-fg-muted">{t('more', { count: total - items.length })}</p>
      ) : null}
      {chosen === null ? null : (
        <DecideDialog
          command={chosen.command}
          kind={kind}
          coupon={chosen.coupon}
          amount={money(chosen.coupon)}
          zone={zone}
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
  kind,
  coupon,
  amount,
  zone,
  csrfToken,
  onClose,
  onDone,
}: {
  readonly command: Command;
  readonly kind: GiveKind;
  readonly coupon: PendingCoupon;
  readonly amount: string;
  readonly zone: string;
  readonly csrfToken: string;
  readonly onClose: (stale: boolean) => void;
  readonly onDone: () => void;
}) {
  const t = useTranslations('coupons');
  const td = useTranslations(`coupons.pending.${kind}.${command}-dialog`);
  const locale = useLocale();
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
    const answer = await run<unknown>(
      `promotions/admin/${kind}-coupons/${encodeURIComponent(coupon.id)}/${command}`,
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
            admin: coupon.requestedByName ?? t('pending.another-admin'),
            ...('orderId' in coupon
              ? { order: shortId(coupon.orderId), reason: t(`apology-reason.${coupon.reason}`) }
              : { promotion: coupon.promotionName ?? '', uses: coupon.maxUses }),
          })}
        </p>
        {coupon.overLimit === null ? null : (
          <p>{t('pending.limit-passed', { limit: t(`pending.limit.${coupon.overLimit}`) })}</p>
        )}
        {'endsAt' in coupon && coupon.endsAt !== null ? (
          <p>
            {t('pending.ends', { when: shortInstantInZone(coupon.endsAt, locale, zone, true) })}
          </p>
        ) : null}
        {coupon.note === null ? null : (
          <p className="break-words">{t('pending.note', { note: coupon.note })}</p>
        )}
        {declines ? (
          <Select
            label={td('reason')}
            placeholder={t('give.reason.choose')}
            value={reason}
            error={missing ? t('give.error.reason.value') : undefined}
            options={DECLINE_REASONS[kind].map((value) => ({
              value,
              label: t(
                kind === 'gift' && value === 'DUPLICATE'
                  ? 'decline-reason.DUPLICATE-gift'
                  : `decline-reason.${value}`,
              ),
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
