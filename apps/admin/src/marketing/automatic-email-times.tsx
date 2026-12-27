'use client';

import { Banner, Button, Dialog, TextAreaField, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useLayoutEffect, useRef, useState } from 'react';
import { CHANGE_REASON_MAX, changeReasonOf, wholeNumberOf } from '../shared/change-reason.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import {
  AUTOMATIC_EMAILS_PATH,
  problemOf,
  timesProof,
  type AutomaticEmail,
} from './automatic-emails-types.ts';

/** The least time between the first and the last moment of a coupon email (the API's rule). */
const COUPON_HOURS = 24;

/**
 * When one automatic email goes out: hours for the welcome and the coupon, days for the customer
 * who has been away. Saving asks for a reason and a two-step code for exactly this change.
 */
export function AutomaticEmailTimesDialog({
  email,
  csrfToken,
  onClose,
  onChanged,
}: {
  readonly email: AutomaticEmail;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** The times changed, here or by another admin: read the page again. */
  readonly onChanged: () => void;
}) {
  const t = useTranslations('automatic-emails');
  const guarded = useGuardedCall();
  const { message, times } = email;
  const name = t(`email.${message}.name`);
  const unit = message === 'win-back' ? 24 : 1;
  const coupon = message === 'coupon-ending';
  const [start, setStart] = useState(String(times.startHours / unit));
  const [stop, setStop] = useState(String(times.stopHours ?? ''));
  const [reason, setReason] = useState('');
  /** How often Save was pressed: errors show from the first time, and take the focus each time. */
  const [tries, setTries] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const fields = useRef<HTMLDivElement>(null);
  const tried = tries > 0;

  const bounds = {
    min: times.minHours / unit + (coupon ? COUPON_HOURS : 0),
    max: times.maxHours / unit,
  };
  const first = wholeNumberOf(start, bounds.min, bounds.max);
  const stopBounds = { min: times.minHours, max: (first ?? bounds.max) - COUPON_HOURS };
  const last = coupon ? wholeNumberOf(stop, stopBounds.min, stopBounds.max) : null;
  const why = changeReasonOf(reason);
  const startError = first === null ? t('times.error.number', bounds) : undefined;
  const stopError = coupon && last === null ? t('times.error.number', stopBounds) : undefined;
  const reasonError = why === null ? t('times.error.reason') : undefined;
  const same = first !== null && first * unit === times.startHours && last === times.stopHours;

  useLayoutEffect(() => {
    if (tries > 0) fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);

  async function save() {
    setTries((count) => count + 1);
    setProblem(null);
    if (busy.current || first === null || stopError !== undefined || why === null) return;
    if (same) return setProblem(t('times.error.same'));
    busy.current = true;
    setPending(true);
    const hours = { startHours: first * unit, stopHours: last };
    const result = await guarded(
      'PUT',
      `${AUTOMATIC_EMAILS_PATH}/${message}/times`,
      { ...hours, reason: why, expectedVersion: times.version },
      csrfToken,
      timesProof(message, hours, times.version),
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      toast.success(t('times.done', { name }));
      onClose();
      return onChanged();
    }
    if (isStepUpCancelled(result)) return;
    if (result.failure.status === 401) return window.location.assign('/session-ended');
    const problem = problemOf(result.failure);
    if (problem === 'changed') {
      toast.error(t('problem.changed'));
      onClose();
      return onChanged();
    }
    setProblem(problem === 'generic' ? t('times.error.generic') : t(`problem.${problem}`));
  }

  return (
    <Dialog
      open
      size="form"
      title={t('times.title', { name })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('times.cancel')}
          </Button>
          <Button loading={pending} onClick={() => void save()}>
            {t('times.save')}
          </Button>
        </>
      }
    >
      <div ref={fields} className="flex flex-col gap-4">
        <TextField
          label={t(`times.start.${message}`)}
          help={t(unit === 24 ? 'times.help-days' : 'times.help-hours', bounds)}
          inputMode="numeric"
          autoComplete="off"
          dir="ltr"
          announceError
          value={start}
          error={tried ? startError : undefined}
          onChange={(event) => setStart(event.target.value)}
        />
        {coupon ? (
          <TextField
            label={t('times.stop')}
            help={t('times.help-hours', stopBounds)}
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
            announceError
            value={stop}
            error={tried ? stopError : undefined}
            onChange={(event) => setStop(event.target.value)}
          />
        ) : null}
        <TextAreaField
          label={t('times.reason')}
          help={t('times.reason-help')}
          rows={3}
          maxLength={CHANGE_REASON_MAX}
          value={reason}
          error={tried ? reasonError : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        <Banner tone="info">
          {t('times.effect')} {t('times.skipped', { message: coupon ? 'coupon' : 'other' })}
        </Banner>
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
      </div>
    </Dialog>
  );
}
