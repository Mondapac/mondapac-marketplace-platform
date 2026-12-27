'use client';

import { Banner, Button, Dialog, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { switchProblemOf } from './errors.ts';
import {
  areaSwitchPath,
  type AreaSwitched,
  type AreaSwitchName,
  type AreaSwitchRow,
} from './types.ts';

/** One asked change: which area, which switch, to what. */
export interface AskedSwitch {
  readonly area: AreaSwitchRow;
  readonly name: string;
  readonly which: AreaSwitchName;
  readonly on: boolean;
}

/**
 * The confirm dialog of one switch of a service area (ADR-0060 phase 2; design 4.3): what turning
 * it on or off does, how many postcodes and sellers the area holds, and that a two-step code is
 * asked. Confirming sends the change once; the shared step-up dialog asks the code and repeats it.
 * A refused change keeps the dialog open with the reason; a stale version reads the list again.
 */
export function SwitchDialog({
  asked,
  csrfToken,
  onClose,
  onSwitched,
  onStale,
}: {
  readonly asked: AskedSwitch;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onSwitched: (next: AreaSwitched) => void;
  readonly onStale: () => void;
}) {
  const t = useTranslations('serviceAreas.switch');
  const guarded = useGuardedCall();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const { area, name, which, on } = asked;
  const waiting = area.waitingCount ?? 0;
  const key = `${which === 'delivery' ? 'delivery' : 'sign-up'}-${on ? 'on' : 'off'}`;

  async function confirm() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    try {
      const result = await guarded<AreaSwitched>(
        'PUT',
        areaSwitchPath(area.code),
        { switch: which, on, expectedVersion: area.version },
        csrfToken,
      );
      if (result.ok) {
        onSwitched(result.body);
        onClose();
        toast.success(t(`done.${key}`, { name }));
        return;
      }
      if (isStepUpCancelled(result)) return;
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      const reason = switchProblemOf(result.failure);
      setProblem(t(`error.${reason}`));
      if (reason === 'stale' || reason === 'not-found') onStale();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      title={t(`title.${key}`, { name })}
      onClose={() => {
        if (!pending) onClose();
      }}
      initialFocus={on ? undefined : cancel}
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={onClose} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button
            variant={on ? 'primary' : 'destructive-solid'}
            onClick={() => void confirm()}
            loading={pending}
            loadingLabel={t('saving')}
          >
            {t(`confirm.${on ? 'on' : 'off'}`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p>{t(`body.${key}`)}</p>
        <p className="text-sm text-fg-muted">
          {t('counts', { postcodes: area.postcodeCount, sellers: area.sellerCount })}
        </p>
        {which === 'sellerOnboarding' && on && waiting > 0 ? (
          <p>{t('waiting', { count: waiting })}</p>
        ) : null}
        <p className="text-sm text-fg-muted">{t('code-asked')}</p>
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
      </div>
    </Dialog>
  );
}
