'use client';

import { CheckboxRow, Switch, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import type { AssistantForm, AssistantFormErrors, NumberField } from './form.ts';
import { usdOf } from './form.ts';
import { ASSISTANT_FEATURES, type AssistantLimits } from './types.ts';

const NUMBERS: readonly NumberField[] = [
  'messagesPerMonth',
  'filesPerMonth',
  'rowsPerFile',
  'dailySpendCapUsd',
];

/**
 * The fields of one `assistant.seller` value: on or off, the monthly quota of the seller team, the
 * rows of one file, the features and the daily spend cap in US dollars. Shared by the plan drawer
 * and the override drawer, so both say the same thing the same way.
 */
export function AssistantFields({
  form,
  errors,
  limits,
  disabled,
  onChange,
}: {
  readonly form: AssistantForm;
  readonly errors: AssistantFormErrors;
  readonly limits: AssistantLimits;
  readonly disabled?: boolean;
  readonly onChange: (next: AssistantForm) => void;
}) {
  const t = useTranslations('memberships');
  const switchLabel = useId();
  const max = (field: NumberField): string =>
    field === 'dailySpendCapUsd' ? usdOf(limits.dailySpendCapMicroUsd) : String(limits[field]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <span id={switchLabel} className="text-sm font-medium text-fg">
          {t('field.enabled')}
        </span>
        <Switch
          aria-labelledby={switchLabel}
          checked={form.enabled}
          disabled={disabled}
          onCheckedChange={(enabled) => onChange({ ...form, enabled })}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {NUMBERS.map((field) => (
          <TextField
            key={field}
            name={field}
            label={t(`field.${field}`)}
            help={t(`field.${field}-help`, { max: max(field) })}
            inputMode={field === 'dailySpendCapUsd' ? 'decimal' : 'numeric'}
            autoComplete="off"
            dir="ltr"
            disabled={disabled}
            value={form[field]}
            error={
              errors[field] === true ? t(`error.field.${field}`, { max: max(field) }) : undefined
            }
            onChange={(event) => onChange({ ...form, [field]: event.target.value })}
          />
        ))}
      </div>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium text-fg">{t('field.features')}</legend>
        {ASSISTANT_FEATURES.map((feature) => (
          <CheckboxRow
            key={feature}
            label={t(`feature.${feature}`)}
            disabled={disabled}
            checked={form.features.includes(feature)}
            onChange={(event) =>
              onChange({
                ...form,
                features: event.target.checked
                  ? [...form.features, feature]
                  : form.features.filter((f) => f !== feature),
              })
            }
          />
        ))}
      </fieldset>
    </div>
  );
}
