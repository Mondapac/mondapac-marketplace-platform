'use client';

import { useId } from 'react';
import { CheckboxRow } from '../form/checkbox-row.tsx';
import { SwitchRow } from '../form/switch-row.tsx';
import { TextField } from '../form/text-field.tsx';
import {
  ISO_WEEKDAYS,
  weekdayName,
  type WeeklyHoursForm,
  type WeeklyHoursProblem,
} from './weekly-hours.ts';

export interface WeeklyHoursCopy {
  readonly limited: string;
  readonly limitedHelp: string;
  readonly days: string;
  readonly from: string;
  readonly until: string;
  readonly timesHelp: string;
  readonly unknownZone: string;
  readonly zone: (zone: string) => string;
  readonly moved: (saved: string, zone: string) => string;
  readonly problem: Readonly<Record<WeeklyHoursProblem, string>>;
}

/** The English words; a panel with languages passes its own as `copy`. */
export const WEEKLY_HOURS_COPY: WeeklyHoursCopy = {
  limited: 'Only on certain days or hours',
  limitedHelp: 'For example every evening, or all day on Tuesdays.',
  days: 'Days',
  from: 'From',
  until: 'To',
  timesHelp:
    'Leave both empty for the whole day. An end earlier than the start runs past midnight into the next day. An end at midnight (00:00) is the end of that day.',
  unknownZone:
    'Days and hours cannot be set right now, because your time zone could not be loaded. Reload the page to try again.',
  zone: (zone: string) => `Days and hours are on the clock of ${zone}.`,
  moved: (saved: string, zone: string) =>
    `These hours were saved on the clock of ${saved}. If you save, they move to the clock of ${zone}.`,
  problem: {
    weekdays: 'Choose at least one day.',
    from: 'Enter a start time, or leave both times empty.',
    until: 'Enter an end time, or leave both times empty.',
    'same-time': 'The start and the end are the same time.',
    always: 'This leaves no time out. Choose fewer days or set the hours, or turn this off.',
    value: 'Check the days and hours.',
  },
};

/** Which control a problem belongs to; the first weekday stands for the days. */
const AT_TIME: Partial<Record<WeeklyHoursProblem, 'from' | 'until'>> = {
  from: 'from',
  until: 'until',
  'same-time': 'until',
};

/**
 * "Only on certain days or hours": a toggle, then the weekdays and the times (marketing plan
 * PR 2.2). The clock is the server's to choose, so the fields say whose it is and never ask.
 */
export function WeeklyHoursFields({
  value,
  zone,
  savedZone = null,
  problem,
  locale,
  disabled: off = false,
  copy = WEEKLY_HOURS_COPY,
  onChange,
}: {
  readonly value: WeeklyHoursForm;
  /** The IANA zone a save puts the hours on; null when it is not known now: nothing can be set. */
  readonly zone: string | null;
  /** The zone the saved hours are on; null without any. */
  readonly savedZone?: string | null;
  readonly problem: WeeklyHoursProblem | null;
  readonly locale: string;
  readonly disabled?: boolean;
  readonly copy?: WeeklyHoursCopy;
  readonly onChange: (value: WeeklyHoursForm) => void;
}) {
  const daysNote = useId();
  const disabled = off || zone === null;
  const at = problem === null ? undefined : AT_TIME[problem];
  const errorAt = (field: 'from' | 'until') =>
    problem !== null && at === field ? copy.problem[problem] : undefined;
  const daysError = problem !== null && at === undefined ? copy.problem[problem] : undefined;
  return (
    <div className="flex flex-col gap-3">
      <SwitchRow
        label={copy.limited}
        help={zone === null ? copy.unknownZone : copy.limitedHelp}
        checked={value.limited}
        disabled={disabled}
        onCheckedChange={(limited) => onChange({ ...value, limited })}
      />
      {value.limited ? (
        <>
          <fieldset
            className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0"
            aria-describedby={daysError === undefined ? undefined : daysNote}
          >
            <legend className="mb-1 p-0 text-sm font-medium text-fg">{copy.days}</legend>
            <div className="grid grid-cols-2 gap-x-6 gap-y-0 sm:grid-cols-4 lg:gap-y-2">
              {ISO_WEEKDAYS.map((day, index) => (
                <CheckboxRow
                  key={day}
                  touch
                  label={weekdayName(day, locale, 'long')}
                  checked={value.weekdays.includes(day)}
                  disabled={disabled}
                  {...(index === 0 && daysError !== undefined ? { 'aria-invalid': true } : {})}
                  onChange={(event) =>
                    onChange({
                      ...value,
                      weekdays: ISO_WEEKDAYS.filter((one) =>
                        one === day ? event.target.checked : value.weekdays.includes(one),
                      ),
                    })
                  }
                />
              ))}
            </div>
            {daysError === undefined ? null : (
              <p id={daysNote} className="m-0 text-sm text-critical-fg">
                {daysError}
              </p>
            )}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            {(['from', 'until'] as const).map((field) => (
              <TextField
                key={field}
                type="time"
                label={copy[field]}
                value={value[field]}
                error={errorAt(field)}
                disabled={disabled}
                onChange={(event) => onChange({ ...value, [field]: event.target.value })}
              />
            ))}
          </div>
          <p className="m-0 text-sm text-fg-muted">{copy.timesHelp}</p>
          {zone === null ? null : (
            <p className="m-0 text-sm text-fg-muted">
              {savedZone === null || savedZone === zone
                ? copy.zone(zone)
                : copy.moved(savedZone, zone)}
            </p>
          )}
        </>
      ) : null}
    </div>
  );
}
