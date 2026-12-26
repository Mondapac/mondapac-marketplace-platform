'use client';

import {
  Banner,
  Button,
  relativeTime,
  SaveBar,
  SettingsPage,
  SettingsSection,
  TextAreaField,
  TextField,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { useWhoOf } from '../settings/last-changed.tsx';
import { CHANGE_REASON_MAX, changeReasonOf, wholeNumberOf } from '../shared/change-reason.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { PAYMENT_WINDOW_PATH, paymentWindowProof, type PaymentWindow } from './types.ts';

const problemOf = ({ code, status }: ApiFailure) =>
  code === 'conflict.retry'
    ? 'stale'
    : code === 'validation.failed'
      ? 'invalid'
      : status === 403
        ? 'denied'
        : status === 503 || status === 0
          ? 'unavailable'
          : 'unknown';

/**
 * Settings › Orders › Payment time limit: how long a new order waits for its card payment. A save
 * asks for a reason and a two-step code for exactly this change; it counts for orders placed after
 * it. Without the manage permission the page is read-only.
 */
export function PaymentWindowPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: PaymentWindow;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('payment-window');
  const tr = useTranslations();
  const locale = useLocale();
  const who = useWhoOf();
  const guarded = useGuardedCall();
  const [saved, setSaved] = useState(initial);
  const [typed, setTyped] = useState(String(initial.minutes));
  const [reason, setReason] = useState('');
  /** Errors show from the first press of Save. */
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const alertRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (failures > 0) alertRef.current?.focus();
  }, [failures]);

  const bounds = { min: saved.minMinutes, max: saved.maxMinutes };
  const minutes = wholeNumberOf(typed, bounds.min, bounds.max);
  const why = changeReasonOf(reason);
  const dirty = canManage && minutes !== saved.minutes;
  const wrong = Number(minutes === null) + Number(why === null);

  function adopt(next: PaymentWindow) {
    setSaved(next);
    setTyped(String(next.minutes));
    setReason('');
    setTried(false);
    setProblem(null);
  }

  async function save() {
    setTried(true);
    if (busy.current || !dirty || minutes === null || why === null) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await guarded<PaymentWindow>(
      'PUT',
      PAYMENT_WINDOW_PATH,
      { minutes, reason: why, expectedVersion: saved.version },
      csrfToken,
      paymentWindowProof(minutes, saved.version),
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      adopt(result.body);
      toast.success(t('saved', { minutes: result.body.minutes }));
      return;
    }
    if (isStepUpCancelled(result)) return;
    if (result.failure.status === 401) return window.location.assign('/session-ended');
    setProblem(problemOf(result.failure));
    setFailures((n) => n + 1);
  }

  async function reload() {
    const fresh = await callApi<PaymentWindow>('GET', PAYMENT_WINDOW_PATH);
    if (fresh.ok) adopt(fresh.body);
    else if (fresh.failure.status === 401) window.location.assign('/session-ended');
  }

  return (
    <SettingsPage
      title={t('title')}
      onSubmit={canManage ? () => void save() : undefined}
      dirty={dirty}
      dirtyCount={dirty ? 1 : 0}
      leave={{
        title: tr('settings.leave.title'),
        message: (info) => tr('settings.leave.message', { count: info.count, page: info.page }),
        stay: tr('settings.leave.stay'),
        leave: tr('settings.leave.leave'),
      }}
      saveBar={
        canManage ? (
          <SaveBar
            count={dirty ? 1 : 0}
            summary={tr('settings.bar.summary', { count: 1 })}
            errorCount={tried ? wrong : 0}
            errorsSummary={tr('settings.bar.errors', { count: wrong })}
            saving={pending}
            labels={{
              region: tr('settings.bar.region'),
              discard: tr('settings.bar.discard'),
              save: tr('settings.bar.save'),
              saving: tr('settings.bar.saving'),
            }}
            onDiscard={() => adopt(saved)}
          />
        ) : null
      }
    >
      <SettingsSection title={t('section')} description={canManage ? t('intro') : t('read-only')}>
        <div className="flex flex-col gap-4 p-5">
          {problem === null ? null : (
            <div ref={alertRef} tabIndex={-1} className="outline-none">
              <Banner tone="critical">
                {t(`error.${problem}`)}
                {problem === 'stale' ? (
                  <>
                    {' '}
                    <Button variant="secondary" onClick={() => void reload()}>
                      {t('reload')}
                    </Button>
                  </>
                ) : null}
              </Banner>
            </div>
          )}
          <TextField
            name="minutes"
            label={t('minutes')}
            help={t('minutes-help', bounds)}
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
            announceError
            disabled={!canManage || pending}
            value={typed}
            error={dirty && tried && minutes === null ? t('error.minutes', bounds) : undefined}
            onChange={(event) => setTyped(event.target.value)}
          />
          {dirty ? (
            <TextAreaField
              label={t('reason')}
              help={t('reason-help')}
              rows={3}
              maxLength={CHANGE_REASON_MAX}
              disabled={pending}
              value={reason}
              error={tried && why === null ? t('error.reason') : undefined}
              onChange={(event) => setReason(event.target.value)}
            />
          ) : null}
          <ul className="m-0 flex list-disc flex-col gap-1 ps-5 text-sm text-fg-muted">
            <li>{t('fact-new')}</li>
            {saved.stockHoldMinutes === null ? null : (
              <li>{t('fact-stock', { minutes: saved.stockHoldMinutes })}</li>
            )}
            <li>{t('fact-cancel')}</li>
          </ul>
          {saved.lastChanged === null ? null : (
            <p className="m-0 text-sm text-fg-muted">
              {t('changed', {
                who: who(saved.lastChanged),
                when: relativeTime(saved.lastChanged.at, locale),
                reason: saved.reason ?? '',
              })}
            </p>
          )}
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
