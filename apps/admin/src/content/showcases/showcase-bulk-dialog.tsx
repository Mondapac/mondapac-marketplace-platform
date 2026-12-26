'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { messageOf } from './showcase-commands.ts';
import { commandPath, type ShowcaseSummary } from './showcase-types.ts';

type Failure = { readonly name: string; readonly reason: string };
type Result = { readonly done: number; readonly failed: readonly Failure[] };

/**
 * Pause or archive the ticked showcases, one request after the other (each command is audited on its
 * own and checked again by the API). It says how many worked and names the ones that did not;
 * those stay as they were. A 401 sends the admin to sign in again.
 */
export function ShowcaseBulkDialog({
  kind,
  showcases,
  csrfToken,
  onClose,
  onFinished,
}: {
  readonly kind: 'pause' | 'archive';
  readonly showcases: readonly ShowcaseSummary[];
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** Some commands ran: the list is read again. */
  readonly onFinished: (result: Result) => void;
}) {
  const t = useTranslations('content.showcases.bulk-dialog');
  const td = useTranslations('content.showcases.dialog.problem');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const inFlight = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);

  async function run() {
    if (inFlight.current) return;
    inFlight.current = true;
    setRunning(true);
    let done = 0;
    const failed: Failure[] = [];
    setProgress(0);
    for (const showcase of showcases) {
      const answer = await callApi('POST', commandPath(showcase.id, kind), {}, csrfToken);
      if (answer.ok) done += 1;
      else if (answer.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      } else {
        failed.push({ name: showcase.internalName, reason: td(messageOf(answer.failure)) });
      }
      setProgress((value) => value + 1);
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
      title={t(`${kind}.title`, { count: showcases.length })}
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
              variant={kind === 'archive' ? 'destructive-solid' : 'primary'}
              loading={running}
              disabled={showcases.length === 0}
              onClick={() => void run()}
            >
              {t(`${kind}.action`, { count: showcases.length })}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {showcases.length === 0 ? (
          <Banner tone="info">{t(`${kind}.none`)}</Banner>
        ) : result === null ? (
          <>
            <p>{t(`${kind}.body`, { count: showcases.length })}</p>
            {running ? (
              <p role="status" className="text-sm font-medium">
                {t('progress', { done: progress, total: showcases.length })}
              </p>
            ) : null}
            <ul className="list-disc ps-5 text-sm">
              {showcases.slice(0, 10).map((showcase) => (
                <li key={showcase.id} className="break-words">
                  <bdi>{showcase.internalName}</bdi>
                </li>
              ))}
            </ul>
            {showcases.length > 10 ? (
              <p className="text-sm text-fg-muted">{t('more', { count: showcases.length - 10 })}</p>
            ) : null}
          </>
        ) : (
          <>
            <Banner tone={result.failed.length === 0 ? 'success' : 'attention'}>
              {t('result', { done: result.done, failed: result.failed.length })}
            </Banner>
            {result.failed.length === 0 ? null : (
              <ul className="list-disc ps-5 text-sm">
                {result.failed.map((failure, index) => (
                  <li key={index} className="break-words">
                    {t('failed-item', { name: failure.name, reason: failure.reason })}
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
