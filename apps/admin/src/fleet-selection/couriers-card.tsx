'use client';

import {
  Banner,
  Button,
  Dialog,
  SettingRow,
  SettingsSection,
  SettingSwitch,
  toast,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import {
  isNoteFailure,
  ReviewNoteField,
  trimmedNote,
  useSentForReview,
} from '../shared/review-note.tsx';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { COURIERS_PATH, courierSwitchesOf, type CourierSwitch } from './couriers.ts';
import type { FleetCode } from './types.ts';

const LINK =
  'text-link underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

const problemOf = ({ code, status }: { readonly code: string; readonly status: number }) => {
  if (code === 'settings.conflict') return 'conflict';
  if (status === 403) return 'denied';
  return status === 503 || status === 0 ? 'unavailable' : 'unknown';
};

/**
 * Which couriers take new orders. Each switch asks first and takes a two-step code, because a courier
 * that is on books deliveries that cost money; nothing here belongs to the page's Save bar.
 */
export function CouriersCard({
  initial,
  canManage,
  csrfToken,
  nameOf,
  bookable,
  onChanged,
}: {
  readonly initial: readonly CourierSwitch[];
  readonly canManage: boolean;
  readonly csrfToken: string;
  readonly nameOf: (fleet: FleetCode) => string;
  /** Whether the server can book the courier now: on, with its keys. */
  readonly bookable: (fleet: FleetCode) => boolean;
  /** A courier was switched: the page reads the fleets again. */
  readonly onChanged: () => Promise<void>;
}) {
  const t = useTranslations('fleets.couriers');
  const [couriers, setCouriers] = useState(initial);
  const [asking, setAsking] = useState<CourierSwitch | null>(null);

  async function reload() {
    const fresh = await callApi<unknown>('GET', COURIERS_PATH);
    const now = fresh.ok ? courierSwitchesOf(fresh.body) : null;
    if (now !== null) setCouriers(now);
    await onChanged();
    return now;
  }

  return (
    <div id="couriers" className="scroll-mt-24">
      <SettingsSection title={t('title')} description={t('intro')}>
        {couriers.map((courier) => (
          <SettingRow
            key={courier.fleet}
            label={nameOf(courier.fleet)}
            disabled={!canManage}
            help={
              courier.on && !bookable(courier.fleet) ? (
                <>
                  {t('on-without-keys')}{' '}
                  <a className={LINK} href={courier.connectionHref}>
                    {t('open-keys')}
                  </a>
                </>
              ) : (
                t(courier.on ? 'on-help' : 'off-help')
              )
            }
          >
            <SettingSwitch checked={courier.on} onCheckedChange={() => setAsking(courier)} />
          </SettingRow>
        ))}
        {asking === null ? null : (
          <SwitchCourierDialog
            courier={asking}
            name={nameOf(asking.fleet)}
            csrfToken={csrfToken}
            onClose={() => setAsking(null)}
            onOutdated={async () => {
              const now = await reload();
              const fresh = now?.find(({ code }) => code === asking.code);
              if (fresh === undefined || fresh.on === asking.on) return setAsking(fresh ?? asking);
              // It already is what was asked for.
              setAsking(null);
              toast.info(t('error.conflict'));
            }}
            onSwitched={async () => {
              await reload();
              toast.success(
                t(asking.on ? 'done-off' : 'done-on', { courier: nameOf(asking.fleet) }),
              );
              setAsking(null);
            }}
          />
        )}
      </SettingsSection>
    </div>
  );
}

function SwitchCourierDialog({
  courier,
  name,
  csrfToken,
  onClose,
  onOutdated,
  onSwitched,
}: {
  readonly courier: CourierSwitch;
  readonly name: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onOutdated: () => Promise<void>;
  readonly onSwitched: () => Promise<void>;
}) {
  const t = useTranslations('fleets.couriers');
  const guarded = useGuardedCall();
  const sentForReview = useSentForReview();
  const cancel = useRef<HTMLButtonElement>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const { code, on, version, reviewed } = courier;

  async function confirm() {
    const sent = reviewed ? trimmedNote(note) : null;
    if (reviewed && sent === null) return setNoteError('required');
    setPending(true);
    setProblem(null);
    const answer = await guarded<{ readonly settings?: readonly unknown[] }>(
      'PUT',
      COURIERS_PATH,
      {
        changes: [{ code, value: on ? 'off' : 'on', expectedVersion: version }],
        ...(sent === null ? {} : { note: sent }),
      },
      csrfToken,
    );
    if (answer.ok) {
      sentForReview(answer.body.settings?.[0]);
      await onSwitched();
      return;
    }
    if (!isStepUpCancelled(answer)) {
      const { failure } = answer;
      if (failure.status === 401) window.location.assign('/session-ended');
      else if (isNoteFailure(failure)) setNoteError('rejected');
      else {
        setProblem(problemOf(failure));
        if (failure.code === 'settings.conflict') await onOutdated();
      }
    }
    setPending(false);
  }

  return (
    <Dialog
      open
      size="form"
      title={t(on ? 'off-title' : 'on-title', { courier: name })}
      initialFocus={cancel}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button ref={cancel} variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button loading={pending} loadingLabel={t('saving')} onClick={() => void confirm()}>
            {t(on ? 'turn-off' : 'turn-on')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="m-0">{t(on ? 'off-body' : 'on-body', { courier: name })}</p>
        {reviewed ? (
          <ReviewNoteField
            value={note}
            onChange={(next) => {
              setNote(next);
              setNoteError(null);
            }}
            error={noteError ?? undefined}
          />
        ) : null}
        {problem === null ? null : <Banner tone="critical">{t(`error.${problem}`)}</Banner>}
        <p className="m-0 text-sm text-fg-muted">{t('code-next')}</p>
      </div>
    </Dialog>
  );
}
