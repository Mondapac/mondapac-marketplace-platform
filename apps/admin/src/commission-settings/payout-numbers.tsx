import { CheckboxRow, SwitchRow, TextField } from '@mondapac/ui';
import { ltr } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { minorToField } from '../disputes/amount.ts';
import { dateFormat, listText } from '../shared/intl.ts';
import { formatMinor, minorOf } from '../shipping/money.ts';
import { MoneyField } from '../wallet/money-field.tsx';

// The payout terms, of the Market and of one seller (ADR-0077). Each is one whole number in the API:
// a weekday bitmask (bit 0 is Monday), a minute of the seller's day, minor units, 24-hour days, or 1
// when an admin approves each payout.

export const PAYOUT_SETTINGS = [
  'payout-days',
  'payout-time',
  'payout-minimum',
  'payout-hold-carrier',
  'payout-hold-seller-click',
  'payout-approval',
] as const;
export type PayoutSettingCode = (typeof PAYOUT_SETTINGS)[number];

export const isPayoutSetting = (setting: string): setting is PayoutSettingCode =>
  (PAYOUT_SETTINGS as readonly string[]).includes(setting);

export interface NumberRange {
  readonly min: number;
  readonly max: number;
}

/** A Monday: the seven dates from it give a language its names of the weekdays. */
const MONDAY = Date.UTC(2024, 0, 1);
const DAY_MS = 86_400_000;
const WEEK = [0, 1, 2, 3, 4, 5, 6] as const;
const HOUR = 60;
const TIME = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;

const daysOf = (mask: number) => WEEK.filter((bit) => (mask & (1 << bit)) !== 0);
const dayName = (bit: number, form: 'long' | 'short', locale: string) =>
  dateFormat(locale, { weekday: form, timeZone: 'UTC' }).format(MONDAY + bit * DAY_MS);
const two = (value: number) => String(value).padStart(2, '0');
const timeOf = (minute: number) => `${two(Math.floor(minute / HOUR))}:${two(minute % HOUR)}`;

/** A number as its field holds it: "10:00", "50.00", or the number itself. */
export function payoutInput(setting: PayoutSettingCode, value: number, currency: string): string {
  if (setting === 'payout-time') return timeOf(value);
  return setting === 'payout-minimum' ? minorToField(String(value), currency) : String(value);
}

/** What the field holds as the number the API takes, or null when it is not one it allows. */
export function typedPayout(
  setting: PayoutSettingCode,
  { min, max }: NumberRange,
  text: string,
  currency: string,
): number | null {
  const clean = text.trim();
  let value: number | null;
  if (setting === 'payout-time') {
    const parts = TIME.exec(clean);
    value = parts === null ? null : Number(parts[1]) * HOUR + Number(parts[2]);
  } else if (setting === 'payout-minimum') {
    value = minorOf(clean.replace(',', '.'), currency);
  } else {
    value = /^\d{1,3}$/.test(clean) ? Number(clean) : null;
  }
  return value !== null && value >= min && value <= max ? value : null;
}

/** The numbers in words, the same on the settings page, the seller's page, the dialogs and the history. */
export function usePayoutWords(currency: string) {
  const t = useTranslations('commission-settings');
  const locale = useLocale();
  return (setting: PayoutSettingCode, value: number): string => {
    switch (setting) {
      case 'payout-days': {
        const days = daysOf(value);
        if (days.length === WEEK.length) return t('payout.every-day');
        const form = days.length === 1 ? 'long' : 'short';
        return listText(
          days.map((bit) => dayName(bit, form, locale)),
          locale,
        );
      }
      case 'payout-time':
        return t('payout.time', { time: ltr(timeOf(value), locale) });
      case 'payout-minimum':
        return formatMinor(String(value), currency, locale);
      case 'payout-hold-carrier':
      case 'payout-hold-seller-click':
        return t('days', { count: value });
      case 'payout-approval':
        return t(value === 1 ? 'payout.by-admin' : 'payout.automatic');
    }
  };
}

/** The field of one payout term. */
export function PayoutNumberField({
  setting,
  range,
  currency,
  text,
  tried,
  onChange,
}: {
  readonly setting: PayoutSettingCode;
  readonly range: NumberRange;
  readonly currency: string;
  readonly text: string;
  /** Whether a try was made: only then it says what is wrong. */
  readonly tried: boolean;
  readonly onChange: (text: string) => void;
}) {
  const t = useTranslations('commission-settings');
  const locale = useLocale();
  const words = usePayoutWords(currency);
  const wrong = tried && typedPayout(setting, range, text, currency) === null;
  const between = { min: words(setting, range.min), max: words(setting, range.max) };
  const field = {
    label: t(`payout.field.${setting}.label`, { currency }),
    help: t(`payout.field.${setting}.help`),
    value: text,
    onChange: (event: { readonly target: { readonly value: string } }) =>
      onChange(event.target.value),
  };
  switch (setting) {
    case 'payout-days': {
      const mask = Number(text);
      return (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium text-fg">{field.label}</legend>
          <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-4 lg:gap-y-2">
            {WEEK.map((bit) => (
              <CheckboxRow
                key={bit}
                touch
                label={dayName(bit, 'long', locale)}
                checked={(mask & (1 << bit)) !== 0}
                aria-invalid={wrong || undefined}
                onChange={() => onChange(String(mask ^ (1 << bit)))}
              />
            ))}
          </div>
          {wrong ? (
            <p role="alert" className="m-0 text-sm text-critical-fg">
              {t('payout.days-required')}
            </p>
          ) : (
            <p className="m-0 text-sm text-fg-muted">{field.help}</p>
          )}
        </fieldset>
      );
    }
    case 'payout-time':
      return (
        <TextField
          {...field}
          type="time"
          dir="ltr"
          error={wrong ? t('payout.time-invalid') : undefined}
        />
      );
    case 'payout-minimum':
      return <MoneyField {...field} error={wrong ? t('value-invalid', between) : undefined} />;
    case 'payout-hold-carrier':
    case 'payout-hold-seller-click':
      return (
        <TextField
          {...field}
          inputMode="numeric"
          autoComplete="off"
          dir="ltr"
          error={wrong ? t('value-invalid', between) : undefined}
        />
      );
    case 'payout-approval':
      return (
        <SwitchRow
          label={field.label}
          help={field.help}
          checked={text === '1'}
          onCheckedChange={(on) => onChange(on ? '1' : '0')}
        />
      );
  }
}
