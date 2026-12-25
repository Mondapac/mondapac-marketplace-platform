import { ltr, phrase } from './direction.ts';

// The one way the panels write numbers, money, dates and times (docs/design/panel-languages.md).
// Every function takes the panel's locale: the language, with the Market's region when it is known
// ("fa-AU"). In every language digits are Latin, the calendar is Gregorian and numbers read
// 1,234,567.50; only words (month names, "3 hours ago", "and") are in the language. English locales
// give exactly what `Intl` gives for them. On a right-to-left page a value with a sign or a symbol
// comes back inside Unicode isolates, so "-$5.00" and "+12%" keep their order in any sentence:
// show these strings, never put them in a field's value or a file.

const cached = <T>(make: (locale: string, options: object) => T) => {
  const made = new Map<string, T>();
  return (locale: string, options: object): T => {
    const key = `${locale}|${JSON.stringify(options)}`;
    let format = made.get(key);
    if (format === undefined) {
      format = make(locale, options);
      made.set(key, format);
    }
    return format;
  };
};

const isEnglish = (locale: string) => new Intl.Locale(locale).language === 'en';

/** The Market's region: "fa-AU", or "fa-IR-u-rg-auzzzz" where the language has a region of its own. */
function regionOf(locale: string): string | undefined {
  const override = /-u-(?:.*-)?rg-([a-z]{2})zzzz/i.exec(locale)?.[1];
  return override?.toUpperCase() ?? new Intl.Locale(locale).region;
}

const numberLocales = new Map<string, string>();

/**
 * The locale numbers are written in: English of the Market's region, which keeps the Market's own
 * short currency sign, or plain English when that region groups or points numbers another way.
 */
export function numberLocaleOf(locale: string): string {
  let result = numberLocales.get(locale);
  if (result === undefined) {
    const region = regionOf(locale);
    const regional = region === undefined ? 'en' : `en-${region}`;
    const usual = new Intl.NumberFormat(regional).format(1234567.5) === '1,234,567.5';
    result = usual ? (isEnglish(locale) ? locale : regional) : 'en';
    numberLocales.set(locale, result);
  }
  return result;
}

/** The locale words around a value are written in: the language, Gregorian, with Latin digits. */
export function wordLocaleOf(locale: string): string {
  if (isEnglish(locale)) return locale;
  return new Intl.Locale(locale, { calendar: 'gregory', numberingSystem: 'latn' }).toString();
}

export interface PanelNumberFormat {
  format(value: number | bigint | Intl.StringNumericLiteral): string;
  formatToParts(value?: number): Intl.NumberFormatPart[];
  resolvedOptions(): Intl.ResolvedNumberFormatOptions;
}

export type PanelRelativeTimeFormat = Pick<Intl.RelativeTimeFormat, 'format'>;

/** Only digits, grouping and point: such a number needs no isolate. */
const PLAIN = /^[\d.,]*$/;

const NUMBER_PARTS: ReadonlySet<string> = new Set(['integer', 'group', 'decimal', 'fraction']);

/**
 * The parts of a worded value ("3 hours", "vor 3 Stunden") with its number written the panels' way:
 * languages differ in the marks and in the size of the groups (Hindi writes 1,23,456).
 */
const withPanelNumber = <T extends { readonly type: string; readonly value: string }>(
  parts: readonly T[],
  number: string,
): T[] => {
  const first = parts.findIndex((part) => NUMBER_PARTS.has(part.type));
  return parts.flatMap((part, index) =>
    index === first ? [{ ...part, value: number }] : NUMBER_PARTS.has(part.type) ? [] : [part],
  );
};

const textOf = (parts: readonly { readonly value: string }[]) =>
  parts.map((part) => part.value).join('');

const makeNumberFormat = (locale: string, options: Intl.NumberFormatOptions): PanelNumberFormat => {
  const own = new Intl.NumberFormat(numberLocaleOf(locale), options);
  if (isEnglish(locale)) return own;
  // A unit or a currency's name is a word: it stays in the language, its number does not.
  if (options.style !== 'unit' && options.currencyDisplay !== 'name') {
    return {
      format: (value: Parameters<PanelNumberFormat['format']>[0]) => {
        const text = own.format(value);
        return PLAIN.test(text) ? text : ltr(text, locale);
      },
      formatToParts: (value?: number) => own.formatToParts(value),
      resolvedOptions: () => own.resolvedOptions(),
    };
  }
  const worded = new Intl.NumberFormat(wordLocaleOf(locale), options);
  const parts = (value: Parameters<PanelNumberFormat['format']>[0]) => {
    const number = textOf(own.formatToParts(value).filter((part) => NUMBER_PARTS.has(part.type)));
    return withPanelNumber(worded.formatToParts(value), number);
  };
  return {
    format: (value: Parameters<PanelNumberFormat['format']>[0]) =>
      phrase(textOf(parts(value)), locale),
    formatToParts: (value?: number) => parts(value ?? Number.NaN),
    resolvedOptions: () => worded.resolvedOptions(),
  };
};

const makeRelativeTimeFormat = (
  locale: string,
  options: Intl.RelativeTimeFormatOptions,
): PanelRelativeTimeFormat => {
  const own = new Intl.RelativeTimeFormat(wordLocaleOf(locale), options);
  if (isEnglish(locale)) return own;
  return {
    format: (value, unit) =>
      textOf(
        withPanelNumber(own.formatToParts(value, unit), formatNumber(Math.abs(value), locale)),
      ),
  };
};

const numbers = cached(makeNumberFormat);
const dates = cached(
  (locale, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(wordLocaleOf(locale), options),
);
const relatives = cached(makeRelativeTimeFormat);
const lists = cached(
  (locale, options: Intl.ListFormatOptions) => new Intl.ListFormat(locale, options),
);

/** `Intl.NumberFormat` by the panels' rules, built once per locale and options. */
export const numberFormat = (
  locale: string,
  options: Intl.NumberFormatOptions = {},
): PanelNumberFormat => numbers(locale, options);

/** `Intl.DateTimeFormat` by the panels' rules, built once per locale and options. */
export const dateFormat = (
  locale: string,
  options: Intl.DateTimeFormatOptions = {},
): Intl.DateTimeFormat => dates(locale, options);

/** `Intl.RelativeTimeFormat` by the panels' rules: "3 hours ago" in the language. */
export const relativeTimeFormat = (
  locale: string,
  options: Intl.RelativeTimeFormatOptions = {},
): PanelRelativeTimeFormat => relatives(locale, options);

/** `Intl.ListFormat`, built once: "a, b and c" in the language. */
export const listFormat = (locale: string, options: Intl.ListFormatOptions = {}): Intl.ListFormat =>
  lists(locale, options);

/** "1,234,567.5". */
export const formatNumber = (
  value: number | bigint,
  locale: string,
  options: Intl.NumberFormatOptions = {},
): string => numberFormat(locale, options).format(value);

/** "12.5%" from a ratio of 0.125. */
export const formatPercent = (
  ratio: number,
  locale: string,
  options: Intl.NumberFormatOptions = {},
): string =>
  numberFormat(locale, { maximumFractionDigits: 1, ...options, style: 'percent' }).format(ratio);

/** An API amount: whole minor units and an ISO 4217 code. */
export interface MoneyValue {
  readonly amount: number | bigint | string;
  readonly currency: string;
}

const WHOLE = /^-?\d+$/;

/**
 * "$1,234.50" from 123450 minor units, with as many decimals as the currency has. The amount never
 * passes through a floating point number. An amount that is not whole minor units is "-".
 */
export function formatMoney(
  money: MoneyValue,
  locale: string,
  options: Intl.NumberFormatOptions = {},
): string {
  const text = String(money.amount);
  if (!WHOLE.test(text)) return '-';
  const own = numberFormat(locale, { style: 'currency', currency: money.currency });
  const decimals = own.resolvedOptions().maximumFractionDigits ?? 0;
  const format = numberFormat(locale, {
    ...options,
    style: 'currency',
    currency: money.currency,
  });
  return format.format(`${text}E-${decimals}` as Intl.StringNumericLiteral);
}

/** An instant as the API sends it, or as code holds it. */
export type Instant = string | number | Date;

const at = (
  value: Instant,
  locale: string,
  options: Intl.DateTimeFormatOptions,
  timeZone: string | undefined,
): string => {
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return '';
  return dateFormat(locale, { ...options, ...(timeZone === undefined ? {} : { timeZone }) }).format(
    instant,
  );
};

/** "25 Dec 2026" in the zone given; a bad value is an empty string, never "Invalid Date". */
export const formatDate = (value: Instant, locale: string, timeZone?: string): string =>
  at(value, locale, { dateStyle: 'medium' }, timeZone);

/** "10:45 am" in the zone given; a bad value is an empty string. */
export const formatTime = (value: Instant, locale: string, timeZone?: string): string =>
  at(value, locale, { timeStyle: 'short' }, timeZone);

/** "25 Dec 2026, 10:45 am" in the zone given; a bad value is an empty string. */
export const formatDateTime = (value: Instant, locale: string, timeZone?: string): string =>
  at(value, locale, { dateStyle: 'medium', timeStyle: 'short' }, timeZone);
