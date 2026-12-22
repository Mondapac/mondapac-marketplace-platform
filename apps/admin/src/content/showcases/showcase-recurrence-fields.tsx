'use client';

import { Banner, CheckboxRow, Select, SwitchRow, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import {
  RECURRENCE_PRESETS,
  WEEKDAYS,
  withPreset,
  type RecurrenceForm,
  type RecurrencePreset,
} from './showcase-recurrence.ts';

/**
 * Repeat weekly: a toggle, then the preset, the weekdays and the hours on the Market's clock. Used
 * in the editor (before the first publish) and in the window dialog.
 */
export function RecurrenceFields({
  value,
  baseline,
  zone,
  problem,
  disabled = false,
  onChange,
}: {
  readonly value: RecurrenceForm;
  readonly baseline: RecurrenceForm;
  readonly zone: string;
  /** A problem code (the panel's or the API's); null when none. */
  readonly problem: string | null;
  readonly disabled?: boolean;
  readonly onChange: (value: RecurrenceForm) => void;
}) {
  const t = useTranslations('content.showcases.recurrence');
  const daysLabel = `${useId()}-days`;
  return (
    <div className="flex flex-col gap-3">
      <SwitchRow
        label={t('repeat')}
        help={t('repeat-help', { zone })}
        checked={value.repeat}
        changed={value.repeat !== baseline.repeat}
        disabled={disabled}
        onCheckedChange={(repeat) => onChange({ ...value, repeat })}
      />
      {value.repeat ? (
        <>
          <Select
            label={t('preset')}
            help={t(`preset-help.${value.preset}`)}
            value={value.preset}
            disabled={disabled}
            options={RECURRENCE_PRESETS.map((preset) => ({
              value: preset,
              label: t(`presets.${preset}`),
            }))}
            onChange={(event) =>
              onChange(withPreset(value, event.target.value as RecurrencePreset))
            }
          />
          <fieldset className="m-0 flex flex-col gap-1 border-0 p-0" aria-describedby={daysLabel}>
            <legend className="mb-1 text-sm font-medium text-fg">{t('days')}</legend>
            <div className="grid grid-cols-2 gap-x-6 gap-y-0 sm:grid-cols-4 lg:gap-y-2">
              {WEEKDAYS.map((day) => (
                <CheckboxRow
                  key={day}
                  touch
                  label={t(`weekdays.${day}`)}
                  checked={value.days.includes(day)}
                  disabled={disabled}
                  onChange={(event) =>
                    onChange({
                      ...value,
                      days: event.target.checked
                        ? [...value.days, day]
                        : value.days.filter((d) => d !== day),
                    })
                  }
                />
              ))}
            </div>
            <p id={daysLabel} className="m-0 text-xs text-fg-muted">
              {t('days-help')}
            </p>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label={t('from')}
              type="time"
              value={value.from}
              disabled={disabled}
              onChange={(event) => onChange({ ...value, from: event.target.value })}
            />
            <TextField
              label={t('to')}
              help={t('to-help')}
              type="time"
              value={value.to}
              disabled={disabled}
              onChange={(event) => onChange({ ...value, to: event.target.value })}
            />
          </div>
        </>
      ) : null}
      {problem === null ? null : (
        <Banner tone="critical">
          {t.has(`problem.${problem}`) ? t(`problem.${problem}`) : t('problem.invalid')}
        </Banner>
      )}
    </div>
  );
}
