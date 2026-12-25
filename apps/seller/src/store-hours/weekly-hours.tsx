'use client';

import {
  Button,
  Icon,
  SettingRow,
  SettingsSection,
  SettingSwitch,
  Switch,
  SWITCH_CHANGED_RING,
  SWITCH_HIT_AREA,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId, useState, type ReactNode } from 'react';
import { CopyDaysDialog } from './copy-days-dialog.tsx';
import { sameDay, type DayDraft, type HoursDraft } from './hours.ts';
import { PeriodsEditor, USUAL_HOURS } from './periods-editor.tsx';
import { useHoursWords } from './wording.ts';

/** The week: the Market's hours, or the store's own, day by day. */
export function WeeklyHours({
  draft,
  saved,
  marketWeek,
  zoneName,
  periodsMax,
  canEdit,
  dayErrors,
  weekError,
  onChange,
}: {
  readonly draft: HoursDraft;
  readonly saved: HoursDraft;
  readonly marketWeek: readonly DayDraft[];
  readonly zoneName: string;
  readonly periodsMax: number;
  readonly canEdit: boolean;
  /** By weekday. */
  readonly dayErrors: ReadonlyMap<number, string>;
  /** What is wrong with the week as a whole. */
  readonly weekError: ReactNode;
  readonly onChange: (change: Partial<Pick<HoursDraft, 'own' | 'week'>>) => void;
}) {
  const t = useTranslations('store-hours');
  const words = useHoursWords();
  const id = useId();
  const [copying, setCopying] = useState(false);
  const editing = canEdit && draft.own;
  const shown = draft.own ? draft.week : marketWeek;

  const setDay = (day: number, change: Partial<DayDraft>) =>
    onChange({
      week: draft.week.map((one, i) => (i === day - 1 ? { ...one, ...change } : one)),
    });
  /** The hours it had before, the Market's of that day, or the hours of another open day. */
  const open = (day: number) => {
    const { periods } = draft.week[day - 1]!;
    const other = [marketWeek[day - 1]!, ...draft.week].find((one) => one.periods.length > 0);
    setDay(day, {
      open: true,
      periods: periods.length > 0 ? periods : (other?.periods ?? [USUAL_HOURS]),
    });
  };

  return (
    <SettingsSection title={t('week.title')} description={t('week.help', { zone: zoneName })}>
      <SettingRow
        settingId="store-hours-own"
        label={t('own.label')}
        help={t(draft.own ? 'own.help-on' : 'own.help-off')}
        changed={draft.own !== saved.own}
        disabled={!canEdit}
      >
        <SettingSwitch
          checked={draft.own}
          onCheckedChange={(own) => onChange({ own })}
          onText={t('on')}
          offText={t('off')}
        />
      </SettingRow>
      <ul aria-label={t('week.title')}>
        {words.weekdays.map(({ day, name }) => {
          const one = shown[day - 1]!;
          return (
            <li
              key={day}
              className="grid gap-3 border-b border-line-row px-5 py-3 last:border-b-0 @[39rem]:grid-cols-[14rem_minmax(0,1fr)] @[39rem]:gap-6"
            >
              {editing ? (
                <div className="flex items-center justify-between gap-4 max-lg:min-h-11 @[39rem]:h-(--mp-size-control)">
                  <span id={`${id}-${day}`} className="text-sm font-medium text-fg">
                    {name}
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <Switch
                      aria-labelledby={`${id}-${day}`}
                      checked={one.open}
                      onCheckedChange={(on) => (on ? open(day) : setDay(day, { open: false }))}
                      className={`${SWITCH_HIT_AREA} ${
                        saved.own && !sameDay(one, saved.week[day - 1]!) ? SWITCH_CHANGED_RING : ''
                      }`}
                    />
                    {/* One width for both words, so that the switches stay in line. */}
                    <span aria-hidden="true" className="w-13 text-sm text-fg-secondary">
                      {t(one.open ? 'open' : 'closed')}
                    </span>
                  </span>
                </div>
              ) : (
                <span className="text-sm font-medium text-fg">{name}</span>
              )}
              {editing ? (
                one.open ? (
                  <PeriodsEditor
                    dayName={name}
                    periods={one.periods}
                    max={periodsMax}
                    error={dayErrors.get(day)}
                    onChange={(periods) => setDay(day, { periods })}
                  />
                ) : null
              ) : (
                <span className="text-sm text-fg-secondary tabular-nums">{words.day(one)}</span>
              )}
            </li>
          );
        })}
      </ul>
      {weekError === undefined ? null : (
        <p role="alert" className="px-5 pb-3 text-sm text-critical-fg">
          {weekError}
        </p>
      )}
      {editing ? (
        <div className="border-t border-line-row px-5 py-3">
          <Button variant="secondary" onClick={() => setCopying(true)}>
            <Icon name="copy" />
            {t('copy.action')}
          </Button>
        </div>
      ) : null}
      {copying ? (
        <CopyDaysDialog
          week={draft.week}
          onClose={() => setCopying(false)}
          onCopy={(from, to) => {
            onChange({
              week: draft.week.map((one, i) => (to.includes(i + 1) ? draft.week[from - 1]! : one)),
            });
            setCopying(false);
          }}
        />
      ) : null}
    </SettingsSection>
  );
}
