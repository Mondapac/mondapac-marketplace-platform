'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { commandPath, type PopupSummary } from './popup-types.ts';

type Result = { readonly done: number; readonly failed: readonly string[] };

/**
 * Pause or archive the ticked popups, one request after the other (each command is audited on its
 * own and checked again by the API). It says how many worked and names the ones that did not;
 * those stay as they were. A 401 sends the admin to sign in again.
 */
export function PopupBulkDialog({
  kind,
  popups,
  csrfToken,
  onClose,
  onFinished,
}: {
  readonly kind: 'pause' | 'archive';
  readonly popups: readonly PopupSummary[];
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** Some commands ran: the list is read again. */
  readonly onFinished: (result: Result) => void;
}) {
  const t = useTranslations('content.popups.bulk-dialog');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const inFlight = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);

  async function run() {
    if (inFlight.current) return;
    inFlight.current = true;
    setRunning(true);
    let done = 0;
    const failed: string[] = [];
    for (const popup of popups) {
      const answer = await callApi('POST', commandPath(popup.id, kind), {}, csrfToken);
      if (answer.ok) done += 1;
      else if (answer.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      } else failed.push(popup.internalName);
    }
    inFlight.current = false;
    setRunning(false);
    const outcome = { done, failed };
    setResult(outcome);
    onFinished(outcome);
  }

  return (
    <Dialog
      open
      initialFocus={cancel}
      title={t(`${kind}.title`, { count: popups.length })}
      onClose={() => (running ? undefined : onClose())}
      actions={
        result !== null ? (
          <Button onClick={onClose}>{t('close')}</Button>
        ) : (
          <>
            <Button ref={cancel} variant="secondary" disabled={running} onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button
              variant="destructive-solid"
              loading={running}
              disabled={popups.length === 0}
              onClick={() => void run()}
            >
              {t(`${kind}.action`, { count: popups.length })}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {popups.length === 0 ? (
          <Banner tone="info">{t(`${kind}.none`)}</Banner>
        ) : result === null ? (
          <>
            <p>{t(`${kind}.body`, { count: popups.length })}</p>
            <ul className="list-disc ps-5 text-sm">
              {popups.slice(0, 10).map((popup) => (
                <li key={popup.id} className="break-words">
                  <bdi>{popup.internalName}</bdi>
                </li>
              ))}
            </ul>
            {popups.length > 10 ? (
              <p className="text-sm text-fg-muted">{t('more', { count: popups.length - 10 })}</p>
            ) : null}
          </>
        ) : (
          <>
            <Banner tone={result.failed.length === 0 ? 'success' : 'attention'}>
              {t('result', { done: result.done, failed: result.failed.length })}
            </Banner>
            {result.failed.length === 0 ? null : (
              <ul className="list-disc ps-5 text-sm">
                {result.failed.map((name, index) => (
                  <li key={index} className="break-words">
                    {name}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
