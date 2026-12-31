'use client';

import { Button, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { usePanelFormat } from '../shared/use-panel-format.ts';
import { CHECKS_ENDPOINT, isRunning, type IntegrityStatus } from './types.ts';

/** "Check now": one request at a time and one an hour, so while it is off it says why and until when. */
export function CheckNow({
  status,
  known,
  now,
  zone,
  csrfToken,
  onAsked,
}: {
  readonly status: IntegrityStatus;
  readonly known: boolean;
  readonly now: number;
  readonly zone: string;
  readonly csrfToken: string;
  /** Reads the state again, also after a refusal: it then says what stands in the way. */
  readonly onAsked: () => Promise<void>;
}) {
  const t = useTranslations('audit-integrity.ask');
  const { dateTime } = usePanelFormat();
  const [busy, setBusy] = useState(false);
  const { openRequest, last, nextRequestAt } = status;
  const reason = !known
    ? t('stale')
    : isRunning(last, now) && openRequest !== null
      ? t('running')
      : openRequest !== null
        ? t('open')
        : nextRequestAt !== null && Date.parse(nextRequestAt) > now
          ? t('wait', {
              time: dateTime(Date.parse(nextRequestAt), { timeStyle: 'short', timeZone: zone }),
            })
          : null;

  async function ask() {
    if (busy || reason !== null) return;
    setBusy(true);
    const answer = await callApi('POST', CHECKS_ENDPOINT, {}, csrfToken);
    if (answer.ok) toast.success(t('done'));
    else if (answer.failure.status === 401) window.location.assign('/session-ended');
    // 409 and 429: somebody was first, and the state read below says so beside the button.
    else if (answer.failure.status === 403) toast.error(t('denied'));
    else if (answer.failure.status !== 409 && answer.failure.status !== 429)
      toast.error(t('failed'));
    await onAsked();
    setBusy(false);
  }

  return (
    <span className="flex flex-wrap items-center sm:justify-end gap-x-3 gap-y-1">
      {reason === null ? null : (
        <span id="check-now-reason" className="text-sm text-fg-muted">
          {reason}
        </span>
      )}
      <Button
        loading={busy}
        softDisabled={reason !== null}
        aria-describedby={reason === null ? undefined : 'check-now-reason'}
        onClick={() => void ask()}
      >
        {t('button')}
      </Button>
    </span>
  );
}
