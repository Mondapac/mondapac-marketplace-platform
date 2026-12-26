'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { problemText } from './slider-dialogs.tsx';
import { sliderApiPath, type SliderRow } from './slider-types.ts';

type Failure = { readonly name: string; readonly reason: string };
type Result = { readonly done: number; readonly failed: readonly Failure[] };

/** The ticked sliders a bulk command can act on: Pause takes those buyers may see, Archive the rest. */
export const bulkSlidersOf = (
  kind: 'pause' | 'archive',
  rows: readonly SliderRow[],
): readonly SliderRow[] =>
  rows.filter((row) => {
    const live = row.publishedVersion !== null && row.status !== 'paused';
    return kind === 'pause' ? live : !live;
  });

/**
 * Pause or archive the ticked sliders (PR 3.1, Reza's review), one request after the other: each
 * command is audited on its own and checked again by the API. It says how many worked and names the
 * ones that did not; those stay as they were. A 401 sends the admin to sign in again.
 */
export function SliderBulkDialog({
  kind,
  sliders,
  csrfToken,
  onClose,
  onFinished,
}: {
  readonly kind: 'pause' | 'archive';
  readonly sliders: readonly SliderRow[];
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** Some commands ran: the list is read again. */
  readonly onFinished: () => void;
}) {
  const t = useTranslations('content.sliders.bulk');
  const ts = useTranslations('content.sliders');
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
    for (const slider of sliders) {
      const answer = await callApi(
        'POST',
        `${sliderApiPath(slider.id)}/${kind}`,
        kind === 'archive' ? { expectedVersion: slider.version } : {},
        csrfToken,
      );
      if (answer.ok) done += 1;
      else if (answer.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      } else {
        failed.push({
          name: slider.name,
          reason: problemText({ ...answer.failure, fields: [] }, ts),
        });
      }
      setProgress((value) => value + 1);
    }
    inFlight.current = false;
    setRunning(false);
    setResult({ done, failed });
    if (done > 0) onFinished();
  }

  return (
    <Dialog
      open
      initialFocus={cancel}
      title={t(`${kind}.title`, { count: sliders.length })}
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
              disabled={sliders.length === 0}
              onClick={() => void run()}
            >
              {t(`${kind}.action`)}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {sliders.length === 0 ? (
          <Banner tone="info">{t(`${kind}.none`)}</Banner>
        ) : result === null ? (
          <>
            <p className="m-0">{t(`${kind}.body`, { count: sliders.length })}</p>
            {running ? (
              <p role="status" className="m-0 text-sm font-medium">
                {t('progress', { done: progress, total: sliders.length })}
              </p>
            ) : null}
            <ul className="m-0 list-disc ps-5 text-sm">
              {sliders.slice(0, 10).map((slider) => (
                <li key={slider.id} className="break-words">
                  <bdi>{slider.name}</bdi>
                </li>
              ))}
            </ul>
            {sliders.length > 10 ? (
              <p className="m-0 text-sm text-fg-muted">
                {t('more', { count: sliders.length - 10 })}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <Banner tone={result.failed.length === 0 ? 'success' : 'attention'}>
              {t('result', { done: result.done, failed: result.failed.length })}
            </Banner>
            {result.failed.length === 0 ? null : (
              <ul className="m-0 list-disc ps-5 text-sm">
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
