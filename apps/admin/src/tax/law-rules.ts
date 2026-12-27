import { useLocale, useTranslations } from 'next-intl';
import { dateFormat, numberFormat } from '../shared/intl.ts';
import { formatMinor, inputOf, minorOf } from '../shipping/money.ts';
import type { LawRuleField, LawRuleValues } from './law-rules-types.ts';

/** How a field is typed and shown: an amount, a month of the year, or a length of time. */
type FieldKind = 'amount' | 'month' | 'days' | 'months' | 'years';
export const kindOf = (name: string): FieldKind => {
  if (name.endsWith('Minor')) return 'amount';
  if (name === 'startMonth') return 'month';
  if (/months$/i.test(name)) return 'months';
  return /years$/i.test(name) ? 'years' : 'days';
};

/** A month's own name; the day and the year do not show. */
export const monthName = (month: number, locale: string): string =>
  dateFormat(locale, { month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2000, month - 1, 1)),
  );

/** A saved value as the text of its input. */
export const inputText = (name: string, value: number | string, currency: string): string =>
  kindOf(name) === 'amount' ? inputOf(String(value), currency) : String(value);

/** What was typed as a whole number within the field's limits, or the option chosen; or null. */
export function typedValue(
  field: LawRuleField,
  text: string,
  currency: string,
): number | string | null {
  if ('options' in field) return field.options.includes(text) ? text : null;
  const { name, min, max } = field;
  const clean = text.trim().replaceAll(',', '');
  const value =
    kindOf(name) === 'amount'
      ? minorOf(clean, currency)
      : /^\d{1,9}$/.test(clean)
        ? Number(clean)
        : null;
  return value === null || value < min || value > max ? null : value;
}

/** The words for a rule's values, in the Market's currency and the page's language. */
export function useRuleWords(currency: string) {
  const t = useTranslations('law-rules');
  const locale = useLocale();
  const valueText = (name: string, value: number | string): string => {
    if (typeof value === 'string') return t(`field.${name}.option.${value}`);
    const kind = kindOf(name);
    if (kind === 'amount') return formatMinor(String(value), currency, locale);
    if (kind === 'month') return monthName(value, locale);
    return t(kind, { count: value, number: numberFormat(locale).format(value) });
  };
  const fieldName = (name: string) => t(`field.${name}.name`);
  return {
    valueText,
    fieldName,
    /** One line per value; a rule with a single value needs no name before it. */
    lines: (fields: readonly LawRuleField[], values: LawRuleValues): readonly string[] =>
      fields.map(({ name }) =>
        fields.length === 1
          ? valueText(name, values[name]!)
          : t('named', { name: fieldName(name), value: valueText(name, values[name]!) }),
      ),
  };
}
