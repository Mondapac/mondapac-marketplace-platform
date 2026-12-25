import { describe, expect, it } from 'vitest';
import {
  dateFormat,
  directionOf,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  formatPercent,
  formatTime,
  isolate,
  listFormat,
  ltr,
  numberFormat,
  numberLocaleOf,
  relativeTimeFormat,
} from './index.ts';

/** The planned panel languages; the helper itself holds no list. */
const LANGUAGES = ['fa', 'ar', 'zh', 'hi', 'ru', 'it', 'fil', 'ms', 'de', 'el', 'ko', 'ja'];
/** Two Markets: Australia, and one whose own English writes numbers the German way. */
const LOCALES = LANGUAGES.flatMap((language) => [language, `${language}-AU`, `${language}-DE`]);
const AT = '2026-12-25T10:45:00.000Z';
const bare = (text: string) => text.replace(/[\u2066-\u2069]/g, '');

describe('numbers and money', () => {
  it.each(LOCALES)('reads 1,234,567.50 in %s', (locale) => {
    const two = { minimumFractionDigits: 2 };
    expect(formatNumber(1234567.5, locale, two)).toBe('1,234,567.50');
    expect(bare(formatPercent(0.125, locale))).toBe('12.5%');
    expect(bare(formatMoney({ amount: '-123456750', currency: 'AUD' }, locale))).toMatch(
      /^-A?\$1,234,567\.50$/,
    );
    // The words around it are in the language, the number is not: groups of three everywhere.
    for (const value of [1234.5, 1234567.5]) {
      const number = formatNumber(value, 'en');
      for (const options of [
        { style: 'unit', unit: 'hour' },
        { style: 'currency', currency: 'AUD', currencyDisplay: 'name', minimumFractionDigits: 1 },
      ] as const) {
        expect(numberFormat(locale, options).format(value)).toContain(number);
      }
      expect(relativeTimeFormat(locale).format(-value, 'day')).toContain(number);
    }
  });

  it("keeps the Market's own currency sign when the locale names its region", () => {
    const money = { amount: '123450', currency: 'AUD' };
    expect(formatMoney(money, 'en-AU')).toBe('$1,234.50');
    expect(formatMoney(money, 'de-AU')).toBe('$1,234.50');
    expect(formatMoney(money, 'zh-Hans-u-rg-auzzzz')).toBe('$1,234.50');
    expect(formatMoney(money, 'de')).toBe('A$1,234.50');
    expect(numberLocaleOf('hi-IN')).toBe('en');
  });

  it('takes the decimals from the currency and never rounds a long amount', () => {
    expect(formatMoney({ amount: 1999, currency: 'JPY' }, 'ja')).toBe('¥1,999');
    expect(formatMoney({ amount: '9007199254740993123', currency: 'AUD' }, 'en-AU')).toBe(
      '$90,071,992,547,409,931.23',
    );
    expect(formatMoney({ amount: '12.5', currency: 'AUD' }, 'en-AU')).toBe('-');
    expect(formatMoney({ amount: '', currency: 'AUD' }, 'en-AU')).toBe('-');
  });
});

describe('dates and words', () => {
  it.each(LOCALES)('writes Latin digits and the Gregorian calendar in %s', (locale) => {
    for (const text of [
      formatDate(AT, locale, 'UTC'),
      dateFormat(locale, { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(AT)),
    ]) {
      expect(text).toContain('2026');
      expect(text).toContain('25');
    }
    expect(formatTime(AT, locale, 'UTC')).toMatch(/10:45/);
    expect(relativeTimeFormat(locale).format(-3, 'hour')).toContain('3');
  });

  it('uses the words of the language', () => {
    expect(formatDate(AT, 'fa', 'UTC')).toBe('25 دسامبر 2026');
    expect(formatDate(AT, 'ru', 'UTC')).toContain('дек');
    expect(relativeTimeFormat('de').format(-3, 'hour')).toBe('vor 3 Stunden');
    expect(listFormat('it').format(['a', 'b'])).toBe('a e b');
  });

  it('writes the time in the zone given, and nothing for a bad value', () => {
    expect(formatDateTime(AT, 'en-AU', 'Australia/Brisbane')).toMatch(/^25 Dec 2026, 8:45\spm$/);
    for (const format of [formatDate, formatTime, formatDateTime]) {
      expect(format('nope', 'fa')).toBe('');
    }
  });
});

describe('an English panel', () => {
  it.each(['en', 'en-AU', 'en-US'])('gets exactly what Intl gives in %s', (locale) => {
    const money = { style: 'currency', currency: 'AUD' } as const;
    const unit = { style: 'unit', unit: 'day', unitDisplay: 'narrow' } as const;
    const date = { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' } as const;
    for (const value of [0, -5, 1234, 1234567.891]) {
      for (const options of [{}, money, unit, { style: 'percent' } as const]) {
        expect(numberFormat(locale, options).format(value)).toBe(
          new Intl.NumberFormat(locale, options).format(value),
        );
      }
    }
    expect(formatDateTime(AT, locale, 'UTC')).toBe(
      new Intl.DateTimeFormat(locale, date).format(new Date(AT)),
    );
    expect(relativeTimeFormat(locale, { numeric: 'auto' }).format(-1, 'day')).toBe('yesterday');
    expect(ltr('+12%', locale)).toBe('+12%');
    expect(isolate('Ada', locale)).toBe('Ada');
  });
});

describe('direction', () => {
  it('comes from the script, so a regional or a script tag works too', () => {
    const rtl = [...LANGUAGES, 'en-AU', 'he', 'ur-AU', 'pa-Arab', 'zh-Hans'].filter(
      (locale) => directionOf(locale) === 'rtl',
    );
    expect(rtl).toEqual(['fa', 'ar', 'he', 'ur-AU', 'pa-Arab']);
  });

  it('isolates a value with a sign or a symbol, and leaves a plain number alone', () => {
    expect(formatNumber(1234.5, 'fa')).toBe('1,234.5');
    expect(formatNumber(-5, 'fa')).toBe('\u2066-5\u2069');
    expect(formatPercent(0.5, 'ar')).toBe('\u206650%\u2069');
    expect(formatNumber(-5, 'de')).toBe('-5');
    // A phrase of the language keeps the order of the page.
    expect(numberFormat('fa', { style: 'unit', unit: 'day' }).format(3)).toBe('\u20673 روز\u2069');
    expect(ltr('ORD-12', 'ar')).toBe('\u2066ORD-12\u2069');
    expect(isolate('Ada', 'fa')).toBe('\u2068Ada\u2069');
    expect(ltr('', 'fa')).toBe('');
  });
});
