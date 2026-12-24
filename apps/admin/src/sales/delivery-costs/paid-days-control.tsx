'use client';

import { Select, TextField, type ListFilterControl } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { DATE_PRESETS, isDatePreset } from '../date-presets.ts';

/** The option that opens the two date fields; no days are chosen yet. */
const CUSTOM = '..';

/**
 * The value of the Paid filter: a preset, or a custom range with a first and a last Market day.
 * Either day alone is enough. The browser's own check refuses a first day after the last one and a
 * day that is still to come.
 */
export function PaidDaysControl({
  control: { label, value, onChange },
  today,
}: {
  readonly control: ListFilterControl;
  /** The Market's day now. */
  readonly today: string;
}) {
  const t = useTranslations('delivery-costs.filter');
  const ts = useTranslations('sales-lists');
  const custom = value !== '' && !isDatePreset(value);
  const [from = '', to = ''] = custom ? value.split('..') : [];
  const days = [
    { key: 'from', day: from, min: undefined, max: to === '' ? today : to },
    { key: 'to', day: to, min: from === '' ? undefined : from, max: today },
  ] as const;
  return (
    <div className="flex flex-col gap-2">
      <Select
        label={label}
        value={custom ? CUSTOM : value}
        placeholder={ts('filter.value-placeholder')}
        options={[
          ...DATE_PRESETS.map((preset) => ({
            value: preset,
            label: ts(`date-preset.${preset}`),
          })),
          { value: CUSTOM, label: t('custom-range') },
        ]}
        onChange={(event) => onChange(event.target.value)}
      />
      {custom ? (
        <div className="flex flex-col gap-2">
          {days.map(({ key, day, min, max }) => (
            <div key={key} className="flex flex-col gap-1">
              {/* The panel hides the labels of its fields; these two need theirs in sight. */}
              <span aria-hidden="true" className="text-sm text-fg-secondary">
                {t(`paid-${key}`)}
              </span>
              <TextField
                label={t(`paid-${key}`)}
                type="date"
                value={day}
                min={min}
                max={max}
                // One day is enough; with none the range would be dropped without a word.
                required={key === 'from' && to === ''}
                onChange={(event) =>
                  onChange(
                    key === 'from'
                      ? `${event.target.value}..${to}`
                      : `${from}..${event.target.value}`,
                  )
                }
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
