'use client';

import { Banner, Button } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { FocusHeading } from './focus-heading.tsx';
import { useLinkToken } from './link-token.ts';
import { formErrorKey, type ErrorKey } from './messages-for-errors.ts';
import { useThrottle } from './use-throttle.ts';

/**
 * Stops the reminders of an unfinished application (seller sign-up journey PR 4.1), without a sign-in.
 * The token comes from the link's fragment and stays in memory. A press and not the opening stops them,
 * so a mail scanner that opens the link changes nothing. A link that is cut off is said to be so.
 */
export function StopRemindersForm() {
  const t = useTranslations('identity');
  const link = useLinkToken();
  const throttle = useThrottle();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ErrorKey>(null);
  const [result, setResult] = useState<'done' | 'rejected' | null>(null);

  async function stop(event: FormEvent) {
    event.preventDefault();
    if (link.state !== 'present' || pending || throttle.blocked) return;
    setPending(true);
    setError(null);
    const answer = await callApi('POST', 'sellers/application-reminders/stop', {
      token: link.token,
    });
    setPending(false);
    if (answer.ok) {
      setResult('done');
      return;
    }
    if (answer.failure.code === 'link.rejected' || answer.failure.code === 'validation.failed') {
      setResult('rejected');
      return;
    }
    if (answer.failure.code === 'request.throttled') {
      throttle.start(answer.failure.details?.retryAfterSeconds ?? 60);
    }
    setError(formErrorKey(answer.failure));
  }

  if (link.state === 'checking') {
    return (
      <p role="status" className="text-fg-muted">
        {t('stop-reminders.checking')}
      </p>
    );
  }
  if (link.state === 'missing' || result !== null) {
    const part = result ?? 'rejected';
    return (
      <div className="flex flex-col gap-5">
        <FocusHeading>{t(`stop-reminders.${part}.title`)}</FocusHeading>
        <p className="text-fg-secondary">{t(`stop-reminders.${part}.body`)}</p>
        <a
          className="inline-flex min-h-12 items-center self-start font-medium text-link underline"
          href="/sign-in"
        >
          {t('stop-reminders.sign-in')}
        </a>
      </div>
    );
  }
  return (
    <form
      method="post"
      onSubmit={(event) => void stop(event)}
      noValidate
      className="flex flex-col gap-5"
    >
      <p className="text-fg-secondary">{t('stop-reminders.body')}</p>
      {error ? <Banner tone="critical">{t(`error.${error.key}`, error.values)}</Banner> : null}
      <Button type="submit" block loading={pending} disabled={throttle.blocked}>
        {t('stop-reminders.submit')}
      </Button>
    </form>
  );
}
