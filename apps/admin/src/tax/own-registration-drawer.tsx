'use client';

import { Banner, RadioGroup, SettingsDrawer, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useDrawerLabels } from '../settings/drawer-labels.ts';
import { isOutdated } from './errors.ts';
import {
  FIRST_OWN_DAY,
  OWN_PATH,
  ownStatusOf,
  type OwnPeriod,
  type OwnRegistrations,
} from './own-registration-types.ts';
import { useOwnWords } from './use-own-words.ts';
import { useTaxCall } from './use-tax-call.ts';

/** What the next period says: the other of the last one, because two in a row never say the same. */
const nextStatus = ({ periods }: OwnRegistrations): boolean | null =>
  periods[0] === undefined ? null : !periods[0].registered;

/**
 * Prepares a day on which Mondapac's registration changes, or the correction of a recorded one. It
 * changes nothing; the page then asks for the reason and the two-step code. The drawer is mounted per
 * opening.
 */
export function OwnRegistrationDrawer({
  own,
  corrects,
  csrfToken,
  onClose,
  onPrepared,
  onReload,
}: {
  readonly own: OwnRegistrations;
  readonly corrects: OwnPeriod | null;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onPrepared: () => void;
  readonly onReload: () => void;
}) {
  const t = useTranslations('tax-settings.own.form');
  const ts = useTranslations('tax-settings.own.status');
  const { errorOf, nameOf } = useOwnWords();
  const { send, pending, problem } = useTaxCall(csrfToken);
  const labels = useDrawerLabels(t('save'));
  const first = {
    registered: corrects?.registered ?? nextStatus(own),
    day: corrects?.startsOn ?? '',
  };
  const [registered, setRegistered] = useState(first.registered);
  const [day, setDay] = useState(first.day);
  const [tries, setTries] = useState(0);
  const fields = useRef<HTMLDivElement>(null);
  const refusal = useRef<HTMLDivElement>(null);
  const tried = tries > 0;
  const wrongDay = day === '' || day < FIRST_OWN_DAY ? t('day-required') : undefined;
  const same = corrects !== null && registered === corrects.registered && day === corrects.startsOn;

  useEffect(() => {
    if (tries > 0) fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);
  // The refusal stands above the fields; the button is pressed at the other end.
  useEffect(() => {
    if (problem !== null) refusal.current?.scrollIntoView?.({ block: 'start' });
  }, [problem]);

  async function save() {
    setTries((n) => n + 1);
    if (registered === null || wrongDay !== undefined || same) return;
    const saved = await send('POST', OWN_PATH, {
      registered,
      startsOn: day,
      replacesId: corrects?.id ?? null,
    });
    if (saved === null) return;
    toast.success(t('saved'));
    onPrepared();
  }

  return (
    <SettingsDrawer
      open
      title={t(corrects === null ? 'title' : 'title-correct')}
      description={corrects === null ? t('about') : t('about-correct', { name: nameOf(corrects) })}
      onClose={() => {
        onClose();
        // Another admin was first.
        if (isOutdated(problem)) onReload();
      }}
      onSubmit={() => void save()}
      pending={pending}
      dirty={registered !== first.registered || day !== first.day}
      labels={labels}
      notice={
        problem === null ? undefined : (
          <div ref={refusal}>
            <Banner tone="critical">{errorOf(problem)}</Banner>
          </div>
        )
      }
    >
      <div ref={fields} className="flex flex-col gap-4">
        <RadioGroup
          legend={t('status')}
          name="tax-own-registration-status"
          value={registered === null ? '' : ownStatusOf(registered)}
          error={tried && registered === null ? t('status-required') : undefined}
          options={(['registered', 'not-registered'] as const).map((value) => ({
            value,
            label: ts(value),
            help: t(`${value}-help`),
          }))}
          onChange={(value) => setRegistered(value === 'registered')}
        />
        <TextField
          type="date"
          label={t('day')}
          help={t('day-help')}
          min={FIRST_OWN_DAY}
          value={day}
          error={tried ? (wrongDay ?? (same ? t('same') : undefined)) : undefined}
          onChange={(event) => setDay(event.target.value)}
        />
      </div>
    </SettingsDrawer>
  );
}
