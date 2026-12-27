'use client';

import {
  Banner,
  Button,
  Card,
  relativeTime,
  SuperTable,
  Switch,
  toast,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useWhoOf } from '../settings/last-changed.tsx';
import { numberFormat } from '../shared/intl.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { AutomaticEmailTimesDialog } from './automatic-email-times.tsx';
import {
  AUTOMATIC_EMAILS_PATH,
  problemOf,
  switchProof,
  type AutomaticEmail,
  type AutomaticEmailName,
  type AutomaticEmails,
} from './automatic-emails-types.ts';

const OTHERS = ['heldOut', 'weeklyLimit', 'noConsent', 'noAddress', 'failed', 'uncertain'] as const;

/**
 * The emails that go out by themselves (marketing plan PR 5.4): a switch for each, and what became
 * of them, in numbers. A switch saves at once; on asks for a fresh two-step code, off does not.
 */
export function AutomaticEmailsView({
  initial,
  manager,
  csrfToken,
}: {
  readonly initial: AutomaticEmails;
  readonly manager: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('automatic-emails');
  const result = useTranslations('campaigns.emails.result');
  const locale = useLocale();
  const who = useWhoOf();
  const guarded = useGuardedCall();
  const [read, setRead] = useState(initial);
  const [saving, setSaving] = useState<string | null>(null);
  const [timing, setTiming] = useState<AutomaticEmailName | null>(null);
  const busy = useRef(false);
  const { mode, days, messages } = read;
  const timed = messages.find(({ message }) => message === timing);

  const span = (hours: number) =>
    hours % 24 === 0 ? t('days', { count: hours / 24 }) : t('hours', { count: hours });
  const whenOf = ({ message, times }: AutomaticEmail) =>
    t(`email.${message}.when`, {
      start: span(times.startHours),
      stop: span(times.stopHours ?? 0),
    });

  async function readAgain() {
    const latest = await callApi<AutomaticEmails>('GET', AUTOMATIC_EMAILS_PATH);
    if (latest.ok) setRead(latest.body);
    return latest.ok;
  }

  async function change(email: AutomaticEmail, isOn: boolean) {
    if (busy.current) return;
    busy.current = true;
    setSaving(email.message);
    const saved = await guarded(
      'PUT',
      `${AUTOMATIC_EMAILS_PATH}/${email.message}`,
      { isOn, expectedVersion: email.version },
      csrfToken,
      switchProof(email),
    );
    if (!saved.ok && saved.failure.status === 401) {
      return window.location.assign('/session-ended');
    }
    if (!isStepUpCancelled(saved)) {
      const name = t(`email.${email.message}.name`);
      if (saved.ok) toast.success(t(isOn ? 'done.on' : 'done.off', { name }));
      else toast.error(t(`problem.${problemOf(saved.failure)}`));
      if (!(await readAgain()) && saved.ok) window.location.reload();
    }
    busy.current = false;
    setSaving(null);
  }

  const columns: readonly SuperColumn<AutomaticEmail>[] = [
    {
      id: 'email',
      header: t('col.email'),
      primary: true,
      headClassName: 'min-w-64',
      cell: (email) => (
        <span className="flex min-w-0 flex-col items-start">
          <span className="font-semibold">{t(`email.${email.message}.name`)}</span>
          <span className="text-sm text-fg-muted">{whenOf(email)}</span>
          {email.times.lastChanged === null ? null : (
            <span className="text-sm text-fg-muted">
              {t('times.changed', {
                who: who(email.times.lastChanged),
                when: relativeTime(email.times.lastChanged.at, locale),
                reason: email.times.reason ?? '',
              })}
            </span>
          )}
          {manager ? (
            <Button
              variant="link"
              size="sm"
              disabled={saving !== null}
              aria-label={t('times.change-of', { name: t(`email.${email.message}.name`) })}
              onClick={() => setTiming(email.message)}
            >
              {t('times.change')}
            </Button>
          ) : null}
        </span>
      ),
    },
    {
      id: 'state',
      header: t('col.state'),
      headClassName: 'min-w-44',
      cell: (email) => (
        <span className="flex flex-col items-start gap-1">
          <span className="inline-flex items-center gap-2 max-lg:min-h-11">
            <Switch
              checked={email.isOn}
              disabled={!manager || saving !== null}
              aria-busy={saving === email.message}
              aria-label={t(`email.${email.message}.name`)}
              onCheckedChange={(isOn) => void change(email, isOn)}
            />
            {t(email.isOn ? 'on' : 'off')}
          </span>
          {email.lastChanged === null ? null : (
            <span className="text-sm text-fg-muted">
              {t('changed', {
                who: who(email.lastChanged),
                when: relativeTime(email.lastChanged.at, locale),
              })}
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'sent',
      header: t('col.sent', { days }),
      numeric: true,
      headClassName: 'min-w-52',
      cell: ({ counts }) => (
        <span className="flex flex-col lg:items-end lg:rtl:items-start">
          <span className="font-semibold">{numberFormat(locale).format(counts.sent)}</span>
          {OTHERS.filter((state) => counts[state] > 0).map((state) => (
            <span key={state} className="text-sm text-fg-muted">
              {state === 'weeklyLimit'
                ? t('weekly-limit', { count: counts[state] })
                : result(state, { count: counts[state] })}
            </span>
          ))}
        </span>
      ),
    },
  ];

  return (
    <Card title={t('card')}>
      <p className="text-fg-muted">
        {t('help', {
          part: numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
            read.holdOutBps / 10_000,
          ),
        })}
      </p>
      {mode === 'live' ? null : <Banner tone="info">{t(`mode-${mode}`)}</Banner>}
      {read.senderReady ? null : <Banner tone="attention">{t('sender')}</Banner>}
      {manager ? null : <p className="text-sm text-fg-muted">{t('view-only')}</p>}
      <SuperTable
        caption={t('card')}
        rows={messages}
        rowId={({ message }) => message}
        rowName={({ message }) => t(`email.${message}.name`)}
        columns={columns}
      />
      {timed === undefined ? null : (
        <AutomaticEmailTimesDialog
          key={timed.message}
          email={timed}
          csrfToken={csrfToken}
          onClose={() => setTiming(null)}
          onChanged={() => {
            void readAgain().then((ok) => {
              if (!ok) window.location.reload();
            });
          }}
        />
      )}
    </Card>
  );
}
