// The minimum order's amount: parsed and shown by the page language and the Market currency's
// exponent (sellers UX 3.1a). Never "x100" and never a bare symbol.

import { numberFormat, numberLocaleOf } from '@mondapac/ui/format';

export const STORE_SETTINGS_EDIT_PERMISSION = 'sellers.store-settings.edit';
export const STORE_SETTINGS_PATH = 'sellers/store-settings';
export const MINIMUM_ORDER_PATH = 'sellers/store-settings/minimum-order';
export const HANDLED_ALLERGENS_PATH = 'sellers/store-settings/handled-allergens';
/** The Market's allergen names, read without the session (a public catalog route). */
export const FOOD_VOCABULARY_PATH = 'catalog/food-vocabulary';

/** `GET sellers/store-settings` and the answer of a save. */
export interface StoreSettingsView {
  readonly version: number;
  /** Minor units of the Market currency; null: no minimum. */
  readonly minimumOrder: { readonly amount: number; readonly currency: string } | null;
  readonly currency: string;
  /** The largest amount, in minor units. */
  readonly maximumAmount: number;
  /** The allergens handled on site (diet and allergen plan, decision P2); absent on an old API. */
  readonly handledAllergens?: readonly string[];
}

/** How many decimals the currency has (AUD 2, JPY 0). */
export function exponentOf(locale: string, currency: string): number {
  return numberFormat(locale, { style: 'currency', currency }).resolvedOptions()
    .maximumFractionDigits as number;
}

/** The Arabic-Indic (U+0660) and Persian (U+06F0) digits, each by its place. */
const DIGITS: Readonly<Record<string, string>> = Object.fromEntries(
  [0x0660, 0x06f0].flatMap((zero) =>
    Array.from({ length: 10 }, (_, i): [string, string] => [
      String.fromCodePoint(zero + i),
      String(i),
    ]),
  ),
);

/** The marks the panels use between thousands and before the decimals. */
function marksOf(locale: string): { readonly group: string; readonly decimal: string } {
  const parts = numberFormat(locale).formatToParts(1234567.5);
  return {
    group: parts.find((part) => part.type === 'group')?.value ?? ',',
    decimal: parts.find((part) => part.type === 'decimal')?.value ?? '.',
  };
}

/**
 * The typed text as minor units: Latin, Persian and Arabic-Indic digits, the locale's grouping and
 * decimal marks, no more decimals than the currency has. Anything else, zero or above `max` is
 * `invalid`; empty text is `empty` (no minimum).
 */
export function parseAmount(
  text: string,
  locale: string,
  currency: string,
  max: number,
): number | 'empty' | 'invalid' {
  const trimmed = text.trim();
  if (trimmed === '') return 'empty';
  const { group, decimal } = marksOf(locale);
  let plain = [...trimmed].map((ch) => DIGITS[ch] ?? ch).join('');
  plain = plain.replace(/\s/g, '');
  // The Arabic separators, whatever the locale's own are.
  plain = plain.replaceAll('٬', group).replaceAll('٫', decimal);
  // Grouping marks only between full groups of three digits ("1,250", never "1,5").
  const [head = '', ...rest] = plain.split(decimal);
  const groups = head.split(group);
  if (groups.length > 1 && !groups.slice(1).every((part) => /^\d{3}$/.test(part))) return 'invalid';
  plain = [groups.join(''), ...rest].join(decimal);
  plain = plain.replace(decimal, '.');
  if (!/^\d*\.?\d*$/.test(plain) || !/\d/.test(plain)) return 'invalid';
  const [whole = '', fraction = ''] = plain.split('.');
  const exponent = exponentOf(locale, currency);
  if (fraction.length > exponent) return 'invalid';
  const minor = Number(`${whole === '' ? '0' : whole}${fraction.padEnd(exponent, '0')}`);
  if (!Number.isSafeInteger(minor) || minor <= 0 || minor > max) return 'invalid';
  return minor;
}

/** The amount for the field: plain digits, the locale's decimal mark, no grouping. */
export function fieldText(minor: number, locale: string, currency: string): string {
  const exponent = exponentOf(locale, currency);
  // A field's value, so plain text: no direction marks.
  return new Intl.NumberFormat(numberLocaleOf(locale), {
    useGrouping: false,
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
  }).format(minor / 10 ** exponent);
}

/** The amount shown as money, with `Intl` and the Market currency. */
export function moneyText(minor: number, locale: string, currency: string): string {
  const exponent = exponentOf(locale, currency);
  return numberFormat(locale, { style: 'currency', currency }).format(minor / 10 ** exponent);
}

/** An example for the error text, such as 50.00. */
export const exampleText = (locale: string, currency: string): string =>
  fieldText(50 * 10 ** exponentOf(locale, currency), locale, currency);
