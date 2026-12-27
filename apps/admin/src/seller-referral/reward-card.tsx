'use client';

import { Card, RadioGroup, SwitchRow, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { MoneyField } from '../wallet/money-field.tsx';
import type { PartyForm, TermsField } from './terms-form.ts';
import { RATE_STARTS, type Party, type RateStart } from './types.ts';

/** What one side gets: a lower commission for a period, an amount off commission, both or neither. */
export function RewardCard({
  party,
  value,
  saved,
  start,
  currency,
  normalRate,
  errorOf,
  onChange,
  onStart,
  onTouched,
}: {
  readonly party: Party;
  readonly value: PartyForm;
  /** As published last; null before the first version. */
  readonly saved: PartyForm | null;
  /** When the lower commission of the new shop starts; null for the shop that invites. */
  readonly start: RateStart | null;
  readonly currency: string;
  /** Null: it cannot be read now, so no lower one can be published. */
  readonly normalRate: string | null;
  readonly errorOf: (field: TermsField) => string | undefined;
  readonly onChange: (patch: Partial<PartyForm>, ...fields: TermsField[]) => void;
  readonly onStart: (start: RateStart) => void;
  readonly onTouched: (field: TermsField) => void;
}) {
  const t = useTranslations('seller-referral.form');
  const text = (key: 'percent' | 'rateMonths' | 'cap' | 'amountOff' | 'amountMonths') => ({
    value: value[key],
    error: errorOf(`${party}.${key}`),
    onBlur: () => onTouched(`${party}.${key}`),
    onChange: (event: { target: { value: string } }) =>
      onChange({ [key]: event.target.value }, `${party}.${key}`),
  });
  const number = (key: 'rateMonths' | 'amountMonths') => ({
    inputMode: 'numeric' as const,
    autoComplete: 'off',
    dir: 'ltr' as const,
    maxLength: 2,
    ...text(key),
  });
  return (
    <Card title={t(`${party}.title`)}>
      <p className="text-sm text-fg-muted">{t(`${party}.help`)}</p>
      <SwitchRow
        label={t('rate.on')}
        help={
          normalRate === null ? t('rate.help-unavailable') : t('rate.help', { rate: normalRate })
        }
        checked={value.rate}
        changed={saved !== null && saved.rate !== value.rate}
        onCheckedChange={(rate) =>
          onChange({ rate }, `${party}.percent`, `${party}.rateMonths`, `${party}.cap`)
        }
      />
      {value.rate ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label={t('rate.percent')}
              inputMode="decimal"
              autoComplete="off"
              dir="ltr"
              maxLength={6}
              {...text('percent')}
            />
            <TextField label={t('rate.months')} {...number('rateMonths')} />
          </div>
          <MoneyField
            label={t('rate.cap', { currency })}
            help={t('rate.cap-help')}
            {...text('cap')}
          />
          {start === null ? null : (
            <RadioGroup
              legend={t('start.label')}
              name="seller-referral-start"
              value={start}
              options={RATE_STARTS.map((one) => ({
                value: one,
                label: t(`start.${one}`),
                help: t(`start.${one}-help`),
              }))}
              onChange={(next) => onStart(RATE_STARTS.find((one) => one === next) ?? 'GOAL')}
            />
          )}
        </>
      ) : null}
      <SwitchRow
        label={t('amount.on')}
        help={t('amount.help')}
        checked={value.amount}
        changed={saved !== null && saved.amount !== value.amount}
        onCheckedChange={(amount) =>
          onChange({ amount }, `${party}.amountOff`, `${party}.amountMonths`)
        }
      />
      {value.amount ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <MoneyField label={t('amount.amount', { currency })} {...text('amountOff')} />
          <TextField label={t('amount.months')} {...number('amountMonths')} />
        </div>
      ) : null}
    </Card>
  );
}
