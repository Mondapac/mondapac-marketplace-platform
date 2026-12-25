'use client';

import { Button, CheckboxRow, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { SpecialGroup } from './hours.ts';
import type { StoreHoursView } from './types.ts';
import { useHoursWords } from './wording.ts';

/**
 * Public holidays with their published dates, ticked by the member and added as closed days; and
 * the occasions whose dates move, which only bring their name: nobody here guesses a date.
 */
export function CalendarDialog({
  calendar,
  groups,
  room,
  onAdd,
  onOccasion,
  onClose,
}: {
  readonly calendar: StoreHoursView['calendar'];
  readonly groups: readonly SpecialGroup[];
  /** How many more days fit. */
  readonly room: number;
  readonly onAdd: (days: readonly SpecialGroup[]) => void;
  readonly onOccasion: (name: string) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('store-hours');
  const words = useHoursWords();
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const isSet = (date: string) => groups.some(({ first, last }) => first <= date && date <= last);
  const tooMany = chosen.length > room;
  return (
    <Dialog
      open
      size="form"
      title={t('calendar.title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          {calendar.holidays.length === 0 ? null : (
            <Button
              disabled={chosen.length === 0 || tooMany}
              onClick={() =>
                onAdd(
                  calendar.holidays
                    .filter(({ date }) => chosen.includes(date))
                    .map(({ date, name }) => ({
                      first: date,
                      last: date,
                      periods: [],
                      label: name,
                    })),
                )
              }
            >
              {t('calendar.add', { count: chosen.length })}
            </Button>
          )}
        </>
      }
      actionsNote={tooMany ? t('calendar.too-many', { count: room }) : undefined}
    >
      <div className="flex flex-col gap-6">
        {calendar.holidays.length === 0 ? null : (
          <fieldset>
            <legend className="text-sm font-medium text-fg">{t('calendar.holidays')}</legend>
            <p className="mb-2 text-sm text-fg-muted">{t('calendar.holidays-help')}</p>
            <div className="flex flex-col lg:gap-2">
              {calendar.holidays.map(({ date, name, note }) => {
                const added = isSet(date);
                const help = [added ? t('calendar.added') : null, note].filter(Boolean).join(' · ');
                return (
                  <CheckboxRow
                    key={date}
                    touch
                    label={t('calendar.holiday', { date: words.date(date), name })}
                    help={help === '' ? undefined : help}
                    disabled={added}
                    checked={added || chosen.includes(date)}
                    onChange={(event) =>
                      setChosen(
                        event.target.checked
                          ? [...chosen, date]
                          : chosen.filter((one) => one !== date),
                      )
                    }
                  />
                );
              })}
            </div>
          </fieldset>
        )}
        {calendar.occasions.length === 0 ? null : (
          <section aria-label={t('calendar.occasions')}>
            <h3 className="text-sm font-medium text-fg">{t('calendar.occasions')}</h3>
            <p className="mb-3 text-sm text-fg-muted">{t('calendar.occasions-help')}</p>
            <div className="flex flex-wrap gap-2">
              {calendar.occasions.map((name) => (
                <Button
                  key={name}
                  variant="secondary"
                  size="sm"
                  aria-label={t('calendar.occasion', { name })}
                  onClick={() => onOccasion(name)}
                >
                  {name}
                </Button>
              ))}
            </div>
          </section>
        )}
      </div>
    </Dialog>
  );
}
