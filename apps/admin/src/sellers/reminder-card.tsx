'use client';

import { ActionRow, Banner, Button, Card, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { reminderPath, REMINDERS_MAX, type SellerReminders } from './progress-types.ts';

/** A message key under `sellers.progress.reminder.error` for each refusal the API names. */
const BY_CODE: Readonly<Record<string, string>> = {
  'reminder.not-needed': 'not-needed',
  'reminder.stopped': 'stopped',
  'reminder.limit-reached': 'limit-reached',
  'reminder.too-soon': 'too-soon',
  'conflict.stale': 'changed',
  'file.not-found': 'not-found',
  'access.denied': 'denied',
  'request.csrf': 'csrf',
};

/** What the page shows is out of date, so it is read again; the toast outlives the button. */
const RELOAD = ['not-needed', 'stopped', 'limit-reached', 'changed', 'not-found'];

export function reminderErrorOf(failure: ApiFailure): string {
  return (
    BY_CODE[failure.code] ??
    (failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown')
  );
}

/**
 * How often the owner of an unfinished application was reminded, and the button that sends one more
 * (seller sign-up journey PR 4.1). The button goes once all were sent or the seller stopped them.
 */
export function ReminderCard({
  sellerId,
  reminders,
  lastSent,
  csrfToken,
}: {
  readonly sellerId: string;
  readonly reminders: SellerReminders | null;
  /** The last one's time, written out in the admin's zone; empty while none went out. */
  readonly lastSent: string;
  /** Null when this admin may not send one. */
  readonly csrfToken: string | null;
}) {
  const t = useTranslations('sellers.progress.reminder');
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const status = useRef<HTMLParagraphElement>(null);
  const over = reminders !== null && (reminders.stopped || reminders.sentCount >= REMINDERS_MAX);

  // The button leaves with the last reminder or a stop, and the focus on it would be lost.
  const pressed = useRef(false);
  useEffect(() => {
    if (over && pressed.current) status.current?.focus();
  }, [over]);

  async function send(token: string): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    pressed.current = true;
    setPending(true);
    setError(null);
    const result = await callApi('POST', reminderPath(sellerId), {}, token);
    busy.current = false;
    setPending(false);
    if (result.ok) {
      toast.success(t('done'));
      router.refresh();
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const key = reminderErrorOf(result.failure);
    if (RELOAD.includes(key)) {
      toast.error(t(`error.${key}`));
      router.refresh();
    } else setError(t(`error.${key}`));
  }

  return (
    <Card title={t('title')}>
      <p className="text-sm text-fg-muted">{t('body')}</p>
      <p ref={status} tabIndex={-1} className="text-sm text-fg">
        {reminders === null
          ? t('none-sent')
          : t('sent', { count: reminders.sentCount, date: lastSent })}
        {reminders?.stopped === true ? ` ${t('stopped')}` : null}
      </p>
      {error === null ? null : <Banner tone="critical">{error}</Banner>}
      {csrfToken === null || over ? null : (
        <ActionRow>
          <Button variant="secondary" loading={pending} onClick={() => void send(csrfToken)}>
            {t('send')}
          </Button>
        </ActionRow>
      )}
    </Card>
  );
}
