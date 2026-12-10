'use client';

import {
  Banner,
  Button,
  Dialog,
  RadioGroup,
  SettingsPage,
  SettingsSection,
  TextField,
} from '@mondapac/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import {
  CUTOUT_DAILY_CAP_MAX,
  CUTOUT_DAILY_CAP_MIN,
  PHOTO_CUTOUT_PATH,
  capOf,
  photoCutoutOf,
  type CutoutMode,
  type PhotoCutout,
} from './types.ts';

type Problem = 'cap' | 'conflict' | 'denied' | 'unknown';

/**
 * Settings › Catalogue › Photo studio › Cutout engine (photo studio phase 2c): the Market's switch
 * for the background-removal model on the photo worker's CPU, and its daily cap. Switching on says
 * first what it costs (a warning dialog), then asks for a fresh two-step code; switching off goes
 * straight through, with no code, so it can be stopped at once. A holder of the view key alone sees
 * the state only. The red banner on every admin page shows while it is on.
 */
export function CutoutPanel({
  initial,
  canManage,
  csrfToken,
  zone,
}: {
  readonly initial: PhotoCutout;
  readonly canManage: boolean;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('photo-cutout.page');
  const format = useFormatter();
  const guarded = useGuardedCall();
  const [state, setState] = useState(initial);
  const [mode, setMode] = useState<CutoutMode>(initial.mode);
  const [cap, setCap] = useState(String(initial.dailyCap));
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saved, setSaved] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);

  const on = state.mode !== 'off';
  const when =
    state.changedAt === null
      ? null
      : format.dateTime(new Date(state.changedAt), {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: zone,
        });
  const parsedCap = capOf(cap);
  const dirty = mode !== state.mode || parsedCap !== state.dailyCap;

  function showState(next: PhotoCutout) {
    setState(next);
    setMode(next.mode);
    setCap(String(next.dailyCap));
  }

  async function reload() {
    const fresh = await callApi<unknown>('GET', PHOTO_CUTOUT_PATH);
    const parsed = fresh.ok ? photoCutoutOf(fresh.body) : null;
    if (parsed !== null) showState(parsed);
  }

  /** Switching on warns first (Reza); anything else goes straight through. */
  function ask() {
    setSaved(false);
    if (parsedCap === null) {
      setProblem('cap');
      return;
    }
    if (state.mode === 'off' && mode !== 'off') setConfirming(true);
    else void save();
  }

  async function save() {
    setConfirming(false);
    if (parsedCap === null) return;
    setBusy(true);
    setProblem(null);
    const answer = await guarded<unknown>(
      'PUT',
      PHOTO_CUTOUT_PATH,
      { mode, dailyCap: parsedCap, expectedVersion: state.version },
      csrfToken,
    );
    setBusy(false);
    if (answer.ok) {
      const parsed = photoCutoutOf(answer.body);
      if (parsed === null) await reload();
      else showState(parsed);
      setSaved(true);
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
    } else if (answer.failure.code === 'validation.failed') setProblem('cap');
    else if (answer.failure.code === 'access.denied') setProblem('denied');
    else setProblem('unknown');
  }

  return (
    <SettingsPage title={t('title')}>
      <SettingsSection title={t('section')} description={t('intro')}>
        <div className="flex flex-col gap-4 px-5 py-4">
          <Banner tone={on ? 'critical' : 'info'} title={on ? t('state-on') : t('state-off')}>
            <p>{on ? t('on-body') : t('off-body')}</p>
            <p className="mt-1">
              {t('runs', { runs: state.runsLast24h, cap: state.dailyCap })}
              {when !== null ? ` ${t('last-at', { when })}` : null}
            </p>
          </Banner>
          {!state.studioOn ? (
            <Banner tone="attention">
              <p>{t('studio-off')}</p>
            </Banner>
          ) : null}
          {canManage ? (
            <>
              <RadioGroup
                legend={t('mode-legend')}
                name="cutout-mode"
                value={mode}
                disabled={busy}
                onChange={(value) => {
                  setMode(value === 'local-cpu' ? 'local-cpu' : 'off');
                  setSaved(false);
                }}
                options={[
                  { value: 'off', label: t('mode-off'), help: t('mode-off-help') },
                  { value: 'local-cpu', label: t('mode-cpu'), help: t('mode-cpu-help') },
                ]}
              />
              <div className="max-w-xs">
                <TextField
                  label={t('cap-label')}
                  help={t('cap-help', { min: CUTOUT_DAILY_CAP_MIN, max: CUTOUT_DAILY_CAP_MAX })}
                  error={problem === 'cap' ? t('cap-invalid') : undefined}
                  inputMode="numeric"
                  value={cap}
                  disabled={busy}
                  onChange={(event) => {
                    setCap(event.target.value);
                    setSaved(false);
                    if (problem === 'cap') setProblem(null);
                  }}
                />
              </div>
              {problem !== null && problem !== 'cap' ? (
                <Banner tone="critical">
                  <p>{t(`problem.${problem}`)}</p>
                </Banner>
              ) : null}
              {saved ? (
                <p className="text-sm" role="status">
                  {t('saved')}
                </p>
              ) : null}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  variant={state.mode === 'off' && mode !== 'off' ? 'destructive-solid' : 'primary'}
                  className="w-full sm:w-auto"
                  disabled={busy || !dirty}
                  onClick={ask}
                >
                  {state.mode === 'off' && mode !== 'off'
                    ? t('turn-on')
                    : mode === 'off' && state.mode !== 'off'
                      ? t('turn-off')
                      : t('save')}
                </Button>
              </div>
              <p className="text-sm">{t('code-note')}</p>
            </>
          ) : (
            <p className="text-sm">{t('view-only')}</p>
          )}
        </div>
      </SettingsSection>
      <Dialog
        open={confirming}
        title={t('confirm-title')}
        onClose={() => setConfirming(false)}
        initialFocus={cancel}
        actions={
          <>
            <Button ref={cancel} variant="secondary" onClick={() => setConfirming(false)}>
              {t('confirm-cancel')}
            </Button>
            <Button variant="destructive-solid" onClick={() => void save()}>
              {t('confirm-turn-on')}
            </Button>
          </>
        }
      >
        <ul className="list-disc space-y-1 ps-5 text-sm">
          <li>{t('confirm-slow')}</li>
          <li>{t('confirm-memory')}</li>
          <li>{t('confirm-only-until')}</li>
          <li>{t('confirm-cap', { cap: parsedCap ?? state.dailyCap })}</li>
        </ul>
        <p className="mt-3 text-sm">{t('confirm-code')}</p>
      </Dialog>
    </SettingsPage>
  );
}
