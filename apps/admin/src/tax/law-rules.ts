import { useLocale, useTranslations } from 'next-intl';
import { dateFormat, numberFormat } from '../shared/intl.ts';
import { formatMinor, inputOf, minorOf } from '../shipping/money.ts';
import type { LawRule, LawRuleField, LawRuleValues } from './law-rules-types.ts';

/** How a field is typed and shown; a time of day is minutes after midnight, `messages` a count. */
type FieldKind = 'amount' | 'month' | 'percent' | 'time' | 'messages' | 'days' | 'months' | 'years';
const KINDS: Readonly<Record<string, FieldKind>> = {
  startMonth: 'month',
  quietFrom: 'time',
  quietUntil: 'time',
  maxMessages: 'messages',
};
export const kindOf = (name: string): FieldKind => {
  if (name.endsWith('Minor')) return 'amount';
  if (name.endsWith('Percent')) return 'percent';
  if (/months$/i.test(name)) return 'months';
  return KINDS[name] ?? (/years$/i.test(name) ? 'years' : 'days');
};

const MINUTES_AN_HOUR = 60;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const inputTime = (minutes: number): string =>
  [Math.floor(minutes / MINUTES_AN_HOUR), minutes % MINUTES_AN_HOUR]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
const minutesOf = (text: string): number | null => {
  const [, hours, minutes] = TIME.exec(text) ?? [];
  return hours === undefined ? null : Number(hours) * MINUTES_AN_HOUR + Number(minutes);
};
/** A time on the wall clock of the Market: no zone is applied to it here. */
const timeText = (minutes: number, locale: string): string =>
  dateFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2000, 0, 1, 0, minutes)),
  );

/** A month's own name; the day and the year do not show. */
export const monthName = (month: number, locale: string): string =>
  dateFormat(locale, { month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2000, month - 1, 1)),
  );

/** A saved value as the text of its input. */
export function inputText(name: string, value: number | string, currency: string): string {
  const kind = kindOf(name);
  if (kind === 'amount') return inputOf(String(value), currency);
  return kind === 'time' && typeof value === 'number' ? inputTime(value) : String(value);
}

/** What was typed as a whole number within the field's limits, or the option chosen; or null. */
export function typedValue(
  field: LawRuleField,
  text: string,
  currency: string,
): number | string | null {
  if ('options' in field) return field.options.includes(text) ? text : null;
  const { name, min, max } = field;
  const clean = text.trim().replaceAll(',', '');
  const kind = kindOf(name);
  const plain = /^\d{1,9}$/.test(clean) ? Number(clean) : null;
  const value =
    kind === 'amount' ? minorOf(clean, currency) : kind === 'time' ? minutesOf(clean) : plain;
  return value === null || value < min || value > max ? null : value;
}

/** Days that records are kept for have other words than days of notice. */
export const wordsOf = ({ hold }: Pick<LawRule, 'hold'>, name: string): string =>
  name === 'days' && hold !== null ? 'keptDays' : name;

/** The words for a rule's values, in the Market's currency and the page's language. */
export function useRuleWords(currency: string) {
  const t = useTranslations('law-rules');
  const locale = useLocale();
  const valueText = (name: string, value: number | string): string => {
    if (typeof value === 'string') return t(`field.${name}.option.${value}`);
    const kind = kindOf(name);
    if (kind === 'amount') return formatMinor(String(value), currency, locale);
    if (kind === 'month') return monthName(value, locale);
    if (kind === 'time') return timeText(value, locale);
    if (kind === 'percent') {
      return numberFormat(locale, { style: 'percent' }).format(value / 100);
    }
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
