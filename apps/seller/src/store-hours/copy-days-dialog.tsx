'use client';

import { Button, CheckboxRow, Dialog, Select } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { DayDraft } from './hours.ts';
import { useHoursWords } from './wording.ts';

/** Puts the hours of one day, closed too, on the days the member ticks. Nothing is saved yet. */
export function CopyDaysDialog({
  week,
  onCopy,
  onClose,
}: {
  readonly week: readonly DayDraft[];
  readonly onCopy: (from: number, to: readonly number[]) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('store-hours');
  const words = useHoursWords();
  const firstOpen = week.findIndex(({ open }) => open);
  const [from, setFrom] = useState(firstOpen < 0 ? 1 : firstOpen + 1);
  const [to, setTo] = useState<readonly number[]>([]);
  const targets = to.filter((day) => day !== from);
  return (
    <Dialog
      open
      title={t('copy.title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button disabled={targets.length === 0} onClick={() => onCopy(from, targets)}>
            {t('copy.confirm', { count: targets.length })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Select
          label={t('copy.from')}
          value={String(from)}
          onChange={(event) => setFrom(Number(event.target.value))}
          options={words.weekdays.map(({ day, name }) => ({
            value: String(day),
            label: t('copy.option', { day: name, hours: words.day(week[day - 1]!) }),
          }))}
        />
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-fg">{t('copy.to')}</legend>
          <div className="flex flex-col lg:gap-2">
            {words.weekdays
              .filter(({ day }) => day !== from)
              .map(({ day, name }) => (
                <CheckboxRow
                  key={day}
                  touch
                  label={name}
                  checked={to.includes(day)}
                  onChange={(event) =>
                    setTo(event.target.checked ? [...to, day] : to.filter((one) => one !== day))
                  }
                />
              ))}
          </div>
        </fieldset>
      </div>
    </Dialog>
  );
}
