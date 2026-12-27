'use client';

import { Banner, Button, Dialog, TextAreaField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { numberFormat } from '../shared/intl.ts';
import { blockedText, isOutdated } from './errors.ts';
import {
  OWN_PATH,
  OWN_RECORD_ACTION,
  OWN_WITHDRAW_ACTION,
  ownStatusOf,
  periodsAfter,
  type OwnPeriod,
  type OwnRegistrations,
} from './own-registration-types.ts';
import { reasonProblem } from './rates.ts';
import { REASON_MAX, REASON_MIN } from './types.ts';
import { useOwnWords } from './use-own-words.ts';
import { useTaxCall } from './use-tax-call.ts';

/**
 * Record a prepared change of Mondapac's own registration, or withdraw the last recorded one (ADR-0073
 * decision 6): what it does, the reason, then a two-step code that works for this row only. A refusal
 * or a wrong code keeps the reason; when another admin was first the page is read again.
 */
export function OwnRegistrationDecision({
  kind,
  own,
  period,
  csrfToken,
  reason,
  onReason,
  onClose,
  onReload,
  onDone,
}: {
  readonly kind: 'record' | 'withdraw';
  readonly own: OwnRegistrations;
  readonly period: OwnPeriod;
  readonly csrfToken: string;
  /** Held by the page, so closing the dialog loses nothing. */
  readonly reason: string;
  readonly onReason: (reason: string) => void;
  readonly onClose: () => void;
  readonly onReload: () => Promise<boolean>;
  readonly onDone: () => void;
}) {
  const t = useTranslations('tax-settings.own');
  const td = useTranslations('tax-settings.own.decision');
  const tk = useTranslations(`tax-settings.own.${kind}`);
  const locale = useLocale();
  const { dayText, errorOf, nameOf } = useOwnWords();
  const { send, pending, problem, clear } = useTaxCall(csrfToken);
  const [tries, setTries] = useState(0);
  const form = useRef<HTMLDivElement>(null);
  const wrong = reasonProblem(reason);
  const outdated = isOutdated(problem);
  const blocked = period.blockedBy === null ? null : blockedText(period.blockedBy);
  const shown = problem ?? blocked;
  const corrected = own.periods.find(({ id }) => id === period.replacesId);
  const before = own.periods[1];
  const after = periodsAfter(own, period, kind);
  // The one that ends this one's time; the days are ISO, so they sort as text.
  const next = after.filter(({ startsOn }) => startsOn > period.startsOn).at(-1);
  const knownAfter = after.some(({ startsOn }) => startsOn <= own.today);
  const started = period.startsOn <= own.today;
  const payouts =
    own.status === 'unknown'
      ? kind === 'withdraw'
        ? null
        : knownAfter
          ? 'go'
          : 'wait'
      : knownAfter
        ? null
        : kind === 'withdraw'
          ? 'stop'
          : 'stop-until';
  const effect =
    kind === 'record'
      ? nameOf(period)
      : td(`${started ? 'back' : 'never'}-${before === undefined ? 'unknown' : 'before'}`, {
          name: nameOf(period),
          before: before === undefined ? '' : nameOf(before),
        });

  useEffect(() => {
    if (tries > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);

  async function confirm() {
    setTries((n) => n + 1);
    if (wrong !== null) return;
    const done = await send(
      'POST',
      `${OWN_PATH}/${encodeURIComponent(period.id)}/${kind}`,
      { version: period.version, reason: reason.trim() },
      {
        actionKey: kind === 'record' ? OWN_RECORD_ACTION : OWN_WITHDRAW_ACTION,
        subject: period.subject,
      },
    );
    if (done === null) return;
    onReason('');
    onClose();
    toast.success(tk('done'));
    await onReload();
    onDone();
  }

  return (
    <Dialog
      open
      size="form"
      title={tk('title')}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {tk('back')}
          </Button>
          {outdated || period.ordersAffected === null ? (
            <Button onClick={() => void onReload().then((read) => read && clear())}>
              {td('reload')}
            </Button>
          ) : (
            <Button
              variant={kind === 'withdraw' ? 'destructive-solid' : 'primary'}
              loading={pending}
              disabled={blocked !== null}
              onClick={() => void confirm()}
            >
              {tk('confirm')}
            </Button>
          )}
        </>
      }
    >
      <div ref={form} className="flex flex-col gap-4">
        {shown === null ? null : (
          <Banner tone={shown === blocked ? 'attention' : 'critical'}>{errorOf(shown)}</Banner>
        )}
        <dl className="m-0 flex flex-col gap-3 wrap-anywhere">
          <div>
            <dt className="text-sm text-fg-muted">{td('happens')}</dt>
            <dd className="m-0" data-testid="tax-own-effect">
              {effect}
              {corrected === undefined ? null : (
                <p className="m-0 mt-1 text-sm text-fg-muted">
                  {td('replaces', { name: nameOf(corrected) })}
                </p>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-fg-muted">{td('orders')}</dt>
            <dd className="m-0">
              {period.ordersAffected === null
                ? td('orders-unread')
                : period.ordersAffected > 0
                  ? td('orders-some', {
                      count: period.ordersAffected,
                      figure: numberFormat(locale).format(period.ordersAffected),
                    })
                  : td('orders-none')}
            </dd>
          </div>
          {kind === 'record' ? (
            <div>
              <dt className="text-sm text-fg-muted">{td('new-orders')}</dt>
              <dd className="m-0">
                {next !== undefined && next.startsOn <= own.today ? (
                  td('new-none')
                ) : (
                  <>
                    {td(
                      `${started ? 'new-now' : 'new-from'}${next === undefined ? '' : '-until'}`,
                      {
                        day: dayText(period.startsOn),
                        next: next === undefined ? '' : dayText(next.startsOn),
                      },
                    )}{' '}
                    {td(`effect.${ownStatusOf(period.registered)}`)}
                  </>
                )}
              </dd>
            </div>
          ) : null}
          {payouts === null ? null : (
            <div>
              <dt className="text-sm text-fg-muted">{td('payouts')}</dt>
              <dd className="m-0">
                {td(`payouts-${payouts}`, {
                  day: dayText(after.at(-1)?.startsOn ?? period.startsOn),
                })}
              </dd>
            </div>
          )}
        </dl>
        <TextAreaField
          label={t('reason')}
          help={tk('reason-help')}
          rows={3}
          value={reason}
          required
          autoComplete="off"
          error={
            wrong === 'long' || (tries > 0 && wrong !== null)
              ? td(`reason-${wrong}`, { min: REASON_MIN, max: REASON_MAX })
              : undefined
          }
          onChange={(event) => onReason(event.target.value)}
        />
        <p className="m-0 text-sm text-fg-muted">{td('code-note')}</p>
      </div>
    </Dialog>
  );
}
