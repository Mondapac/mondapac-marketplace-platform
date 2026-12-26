'use client';

import { Banner, Button, ConfirmAction, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { problemOf, useCouponCommand, type CouponProblem } from './coupon-commands.ts';
import type { CouponTarget } from './types.ts';

const cancelPath = (id: string) => `promotions/admin/coupons/${encodeURIComponent(id)}/cancel`;

/** Cancel one customer's coupon, after saying which one and what happens to its orders. */
export function CancelCouponDialog({
  coupon,
  csrfToken,
  onClose,
  onDone,
}: {
  readonly coupon: CouponTarget;
  readonly csrfToken: string;
  /** `stale`: the coupon changed meanwhile and has to be read again. */
  readonly onClose: (stale: boolean) => void;
  readonly onDone: () => void;
}) {
  const t = useTranslations('coupons');
  const command = useCouponCommand(csrfToken);
  const [problem, setProblem] = useState<CouponProblem | null>(null);
  const stale = problem === 'changed';

  async function confirm() {
    const answer = await command.run(cancelPath(coupon.id), {});
    if (answer.kind === 'done') onDone();
    else if (answer.kind === 'failed') setProblem(problemOf(answer.failure));
  }

  return (
    <ConfirmAction
      open
      level={2}
      title={t('cancel.title', { name: coupon.name })}
      body={t('cancel.body', { detail: coupon.detail })}
      rowName={coupon.name}
      confirmLabel={t('cancel.action')}
      cancelLabel={t('cancel.keep')}
      pending={command.pending}
      confirmDisabled={stale}
      error={problem === null ? null : t(`problem.${problem}`)}
      onConfirm={() => void confirm()}
      onCancel={() => onClose(stale)}
    />
  );
}

const SHOWN = 10;

/**
 * Cancel the ticked coupons, one request after the other (each is checked and audited on its own).
 * The dialog says how many rows are left out, and afterwards which coupons could not be cancelled.
 */
export function BulkCancelDialog({
  coupons,
  leftOut,
  elsewhere,
  csrfToken,
  onClose,
  onFinished,
}: {
  /** Those of the ticked rows that can be cancelled. */
  readonly coupons: readonly CouponTarget[];
  /** Ticked, but not a customer's open coupon. */
  readonly leftOut: number;
  /** Ticked on other pages of the list: they are not cancelled here. */
  readonly elsewhere: number;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onFinished: () => void;
}) {
  const t = useTranslations('coupons.bulk-cancel');
  const command = useCouponCommand(csrfToken);
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState<readonly CouponTarget[] | null>(null);
  const keep = useRef<HTMLButtonElement>(null);

  async function run() {
    if (running) return;
    setRunning(true);
    const refused: CouponTarget[] = [];
    for (const coupon of coupons) {
      const answer = await command.run(cancelPath(coupon.id), {});
      if (answer.kind === 'silent') return;
      if (answer.kind === 'failed') refused.push(coupon);
    }
    setRunning(false);
    setFailed(refused);
    onFinished();
  }

  const names = (list: readonly CouponTarget[]) => (
    <>
      <ul className="list-disc ps-5 text-sm">
        {list.slice(0, SHOWN).map(({ id, name, detail }) => (
          <li key={id} className="break-words">
            <bdi>{name}</bdi> · <bdi>{detail}</bdi>
          </li>
        ))}
      </ul>
      {list.length > SHOWN ? (
        <p className="text-sm text-fg-muted">{t('more', { count: list.length - SHOWN })}</p>
      ) : null}
    </>
  );

  return (
    <Dialog
      open
      initialFocus={keep}
      title={t('title', { count: coupons.length })}
      onClose={() => (running ? undefined : onClose())}
      actions={
        failed !== null || coupons.length === 0 ? (
          <Button onClick={onClose}>{t('close')}</Button>
        ) : (
          <>
            <Button ref={keep} variant="secondary" disabled={running} onClick={onClose}>
              {t('keep', { count: coupons.length })}
            </Button>
            <Button variant="destructive-solid" loading={running} onClick={() => void run()}>
              {t('action', { count: coupons.length })}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {coupons.length === 0 ? (
          <Banner tone="info">{t('none')}</Banner>
        ) : failed === null ? (
          <>
            <p>{t('body', { count: coupons.length })}</p>
            {names(coupons)}
            {leftOut === 0 ? null : (
              <p className="text-sm text-fg-muted">{t('left-out', { count: leftOut })}</p>
            )}
          </>
        ) : (
          <>
            <Banner tone={failed.length === 0 ? 'success' : 'attention'}>
              {t('result', { done: coupons.length - failed.length, failed: failed.length })}
            </Banner>
            {failed.length === 0 ? null : names(failed)}
          </>
        )}
        {failed !== null || elsewhere === 0 ? null : (
          <p className="text-sm text-fg-muted">{t('other-pages', { count: elsewhere })}</p>
        )}
      </div>
    </Dialog>
  );
}
