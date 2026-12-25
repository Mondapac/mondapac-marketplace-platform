'use client';

import { Button, ChoiceChips, Dialog, Select } from '@mondapac/ui';
import { useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { useNow } from '../orders/accept-countdown.tsx';
import { statusProblem } from './problems.ts';
import {
  backAt,
  endOf,
  lengthsAt,
  PAUSE_REASONS,
  STATUS_BUSY_PATH,
  STATUS_PAUSE_PATH,
  storeStatusNowOf,
  type StoreStatusNow,
} from './types.ts';
import { refreshStoreStatus } from './use-store-status.ts';
import { useStatusWords } from './wording.ts';

const UNTIL_OPENING = 'opening';
const USUAL_MINUTES = 60;

/**
 * Sets the store busy or pauses it, from now: for how long, what changes, and the very words buyers
 * will read. Nothing here touches the orders the store already has, and the dialog says so.
 */
export function ShortStatusDialog({
  kind,
  view,
  csrfToken,
  onDone,
  onClose,
}: {
  readonly kind: 'busy' | 'paused';
  readonly view: StoreStatusNow;
  readonly csrfToken: string;
  readonly onDone: (view: StoreStatusNow) => void;
  readonly onClose: () => void;
}) {
  // The end moves with the clock while the dialog is open.
  const now = useNow(5_000);
  const { t, when, weekday, daysAhead } = useStatusWords(view.zone, now);
  const [picked, setPicked] = useState<number | null>(USUAL_MINUTES);
  const [extra, setExtra] = useState(view.limits.busyStepsMinutes[0] ?? 0);
  const [reason, setReason] = useState<string>(PAUSE_REASONS[0]);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const lengths = lengthsAt(view, now);
  // A length that no longer fits before the next opening gives way to the longest one left.
  const minutes = lengths.includes(picked) ? picked : null;
  const until = endOf(view, minutes, now);
  const back = backAt(view.openTimes, until);
  const latest = Date.parse(view.latestShortEnd);
  const atOpening = view.openTimes.some((one) => Date.parse(one.start) === latest);
  const p = kind === 'busy' ? 'busy' : 'pause';

  const lengthName = (length: number | null): string => {
    if (length !== null) return t('length.minutes', { minutes: length });
    if (!atOpening) return t('length.until', { time: when(latest) });
    return t('length.opening', {
      days: daysAhead(latest),
      weekday: weekday(latest),
    });
  };
  const seen =
    kind === 'busy'
      ? t('buyers.busy', { minutes: extra })
      : back === null
        ? t('buyers.closed')
        : t(daysAhead(back) <= 0 ? 'buyers.back-today' : 'buyers.back', { when: when(back) });
  const noEffect = kind === 'paused' && back !== null && backAt(view.openTimes, now) === back;

  async function save() {
    if (saving) return;
    setSaving(true);
    setProblem(null);
    const answer = await callApi<unknown>(
      'POST',
      kind === 'busy' ? STATUS_BUSY_PATH : STATUS_PAUSE_PATH,
      kind === 'busy' ? { minutes, extraMinutes: extra } : { minutes, reason },
      csrfToken,
    );
    setSaving(false);
    if (answer.ok) {
      const next = storeStatusNowOf(answer.body);
      if (next !== null) onDone(next);
      else setProblem('unavailable');
      return;
    }
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(statusProblem(answer.failure));
    // Refused because the store is not as it was shown.
    void refreshStoreStatus();
  }

  return (
    <Dialog
      open
      size="form"
      title={t(`${p}.title`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button loading={saving} onClick={() => void save()}>
            {minutes === null
              ? t(`${p}.confirm-until`, { time: when(until) })
              : t(`${p}.confirm`, { minutes })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p>{t(`${p}.body`)}</p>
        {kind === 'busy' ? (
          <Choice label={t('busy.extra')}>
            <ChoiceChips
              wrap
              label={t('busy.extra')}
              value={String(extra)}
              options={view.limits.busyStepsMinutes.map((step) => ({
                value: String(step),
                label: t('busy.extra-option', { minutes: step }),
              }))}
              onChange={(value) => setExtra(Number(value))}
            />
          </Choice>
        ) : null}
        <Choice label={t('length.label')}>
          <ChoiceChips
            wrap
            label={t('length.label')}
            value={minutes === null ? UNTIL_OPENING : String(minutes)}
            options={lengths.map((length) => ({
              value: length === null ? UNTIL_OPENING : String(length),
              label: lengthName(length),
            }))}
            onChange={(value) => setPicked(value === UNTIL_OPENING ? null : Number(value))}
          />
        </Choice>
        {kind === 'paused' ? (
          <Select
            label={t('pause.reason')}
            help={t('pause.reason-help')}
            value={reason}
            options={PAUSE_REASONS.map((one) => ({
              value: one,
              label: t(`pause.reasons.${one}`),
            }))}
            onChange={(event) => setReason(event.target.value)}
          />
        ) : null}
        <div className="rounded-md border border-line bg-muted px-4 py-3 text-sm">
          <p className="text-fg-muted">{t('buyers.title')}</p>
          <p className="font-medium text-fg">{seen}</p>
          {kind === 'paused' ? <p>{t('buyers.later')}</p> : null}
        </div>
        {noEffect ? <p className="text-sm">{t('pause.no-effect')}</p> : null}
        {kind === 'busy' && view.shortStatus?.kind === 'paused' ? (
          <p className="text-sm">{t('busy.ends-pause')}</p>
        ) : null}
        <p className="text-sm">{t(`${p}.existing`)}</p>
        {problem === null ? null : (
          <p role="alert" className="text-sm text-critical-fg">
            {t(`error.${problem}`)}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** The question over a row of chips; the chips carry it as their own name. */
function Choice({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p aria-hidden="true" className="text-sm font-medium text-fg">
        {label}
      </p>
      {children}
    </div>
  );
}
