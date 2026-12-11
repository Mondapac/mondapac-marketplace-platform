'use client';

import { Banner, Button, Dialog, SettingsSection, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import {
  PHOTO_STUDIO_REPROCESS_PATH,
  durationOf,
  studioReprocessOf,
  studioReprocessStartedOf,
  type StudioReprocess,
} from './studio-reprocess.ts';

type Problem = 'conflict' | 'studio-off' | 'denied' | 'unknown';

/**
 * Settings › Catalogue › Photo studio › Re-process all (photo studio phase 3b): queues every
 * product photo again with the current studio settings. Kept apart from Save, below the studio
 * settings: the button first reads the numbers afresh, then a confirm dialog shows how many photos
 * this press queues and the rough time, and the press asks for a fresh two-step code. The button
 * stays enabled even when the loaded numbers say nothing waits: settings saved above since then
 * make every photo wait again, and the fresh read decides. One press
 * queues up to the API's cap; the panel says when photos are left for another press.
 */
export function ReprocessPanel({
  initial,
  csrfToken,
}: {
  /** Null when the read failed: the section says so and the rest of the page still works. */
  readonly initial: StudioReprocess | null;
  readonly csrfToken: string;
}) {
  if (initial === null) return <ReprocessUnavailable />;
  return <ReprocessForm initial={initial} csrfToken={csrfToken} />;
}

function ReprocessUnavailable() {
  const t = useTranslations('photo-cutout.reprocess');
  return (
    <SettingsSection title={t('section')} description={t('intro')}>
      <div className="px-5 py-4">
        <Banner tone="critical">
          <p>{t('load-failed')}</p>
        </Banner>
      </div>
    </SettingsSection>
  );
}

function ReprocessForm({
  initial,
  csrfToken,
}: {
  readonly initial: StudioReprocess;
  readonly csrfToken: string;
}) {
  const t = useTranslations('photo-cutout.reprocess');
  const guarded = useGuardedCall();
  const cancel = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState(initial);
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const thisPress = Math.min(state.waiting, state.pressMax);
  const time = durationOf(state.estimateSeconds);

  async function reload(): Promise<StudioReprocess | null> {
    const fresh = await callApi<unknown>('GET', PHOTO_STUDIO_REPROCESS_PATH);
    const read = fresh.ok ? studioReprocessOf(fresh.body) : null;
    if (read !== null) setState(read);
    return read;
  }

  async function openDialog() {
    setReading(true);
    setProblem(null);
    const read = await reload();
    setReading(false);
    if (read === null) {
      toast.error(t('problem.unknown'));
      return;
    }
    // The studio settings above may have been saved since the page loaded: the fresh numbers
    // decide, and the status line says why nothing opens.
    if (read.studioEnabled && read.waiting > 0) setOpen(true);
    else toast.info(read.studioEnabled ? t('status-none') : t('status-off'));
  }

  async function start() {
    setBusy(true);
    setProblem(null);
    const answer = await guarded<unknown>(
      'POST',
      PHOTO_STUDIO_REPROCESS_PATH,
      { expectedVersion: state.version },
      csrfToken,
    );
    setBusy(false);
    if (answer.ok) {
      const started = studioReprocessStartedOf(answer.body);
      setOpen(false);
      await reload();
      toast.success(
        started === null || started.remaining === 0
          ? t('queued', { count: started?.queued ?? thisPress })
          : t('queued-more', { count: started.queued, remaining: started.remaining }),
      );
      return;
    }
    if (isStepUpCancelled(answer)) return;
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (answer.failure.code === 'conflict.stale') {
      await reload();
      setProblem('conflict');
    } else if (answer.failure.code === 'studio.off') {
      await reload();
      setOpen(false);
      setProblem('studio-off');
    } else if (answer.failure.code === 'access.denied') setProblem('denied');
    else setProblem('unknown');
  }

  const status = !state.studioEnabled
    ? t('status-off')
    : state.waiting === 0
      ? t('status-none')
      : t('status-waiting', { count: state.waiting, legacy: state.legacy });

  return (
    <SettingsSection title={t('section')} description={t('intro')}>
      <div className="flex flex-col gap-4 px-5 py-4">
        <p className="text-sm">{status}</p>
        {problem !== null && !open ? (
          <Banner tone="critical">
            <p>{t(`problem.${problem}`)}</p>
          </Banner>
        ) : null}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            variant="secondary"
            className="w-full sm:w-auto"
            disabled={reading}
            loading={reading}
            loadingLabel={t('reading')}
            onClick={() => void openDialog()}
          >
            {t('button')}
          </Button>
        </div>
        <p className="text-sm text-fg-muted">{t('note')}</p>
      </div>
      <Dialog
        open={open}
        title={t('dialog.title')}
        onClose={() => {
          if (!busy) setOpen(false);
        }}
        initialFocus={cancel}
        actions={
          <>
            <Button ref={cancel} variant="secondary" disabled={busy} onClick={() => setOpen(false)}>
              {t('dialog.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={busy}
              loadingLabel={t('dialog.starting')}
              disabled={busy || thisPress === 0}
              onClick={() => void start()}
            >
              {t('dialog.confirm', { count: thisPress })}
            </Button>
          </>
        }
        actionsNote={t('dialog.code-note')}
      >
        <div className="flex flex-col gap-3" aria-live="polite">
          {problem !== null ? <Banner tone="critical">{t(`problem.${problem}`)}</Banner> : null}
          <p>
            {t('dialog.count', { count: thisPress, legacy: Math.min(state.legacy, thisPress) })}
          </p>
          <p>
            {time.hours === 0
              ? t('dialog.time-minutes', { minutes: time.minutes })
              : time.minutes === 0
                ? t('dialog.time-hours', { hours: time.hours })
                : t('dialog.time-hours-minutes', { hours: time.hours, minutes: time.minutes })}
          </p>
          {state.waiting > state.pressMax ? (
            <p>{t('dialog.more', { max: state.pressMax, rest: state.waiting - state.pressMax })}</p>
          ) : null}
          {state.cutoutMode !== 'off' ? <p>{t('dialog.cutout')}</p> : null}
          <p className="text-fg-muted">{t('dialog.shop')}</p>
        </div>
      </Dialog>
    </SettingsSection>
  );
}
