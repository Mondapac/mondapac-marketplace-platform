import { describe, expect, it } from 'vitest';
import { percentOf } from '../commission/types.ts';
import { formatMoney, percentChange } from '../pricing/format.ts';
import { exponentOf, formatMinor } from '../shipping/money.ts';
import { timeOf } from '../customers/format.ts';
import { dayAndTime, formatInstant, formatInstantInZone, shortInstant } from './format.ts';
import { dateFormat, listText, midSentence, midSentenceStart, numberFormat } from './intl.ts';

// Two Market fixtures (CLAUDE.md): AU, and a synthetic Market with another locale and currency.
const AU = { locale: 'en-AU', currency: 'AUD' };
const DE = { locale: 'de-DE', currency: 'EUR' };

describe('formats follow the Market locale', () => {
  it('formats an instant in UTC under each locale', () => {
    expect(formatInstant('2026-10-09T23:30:00.000Z', AU.locale)).toMatch(
      /^9 Oct 2026, 11:30\s?pm UTC$/i,
    );
    expect(formatInstant('2026-10-09T23:30:00.000Z', DE.locale)).toMatch(
      /^09\.10\.2026, 23:30 UTC$/,
    );
  });

  it('keeps the dash for a missing or bad instant in every locale', () => {
    for (const { locale } of [AU, DE]) {
      expect(formatInstant(null, locale)).toBe('-');
      expect(formatInstant('nope', locale)).toBe('-');
      expect(shortInstant(null, locale)).toBe('-');
      expect(shortInstant('nope', locale)).toBe('-');
    }
  });

  it('writes a short instant with the year only when it is not this one', () => {
    const lastYear = `${new Date().getUTCFullYear() - 1}-10-09T23:30:00.000Z`;
    expect(shortInstant(lastYear, AU.locale)).toContain(String(new Date().getUTCFullYear() - 1));
    expect(shortInstant(lastYear, DE.locale)).toMatch(/^9\. Okt\.? \d{4}, 23:30$/);
    const thisYear = `${new Date().getUTCFullYear()}-10-09T23:30:00.000Z`;
    expect(shortInstant(thisYear, AU.locale)).not.toMatch(/\d{4}/);
  });

  it('formats minor units in the Market currency and locale', () => {
    expect(formatMinor('1999', AU.currency, AU.locale)).toBe('$19.99');
    expect(formatMinor('123450', DE.currency, DE.locale)).toBe('€1,234.50');
    expect(formatMoney({ amount: '1999', currency: AU.currency }, AU.locale)).toBe('$19.99');
    expect(formatMoney({ amount: '1999', currency: DE.currency }, DE.locale)).toBe('€19.99');
    expect(formatMoney({ amount: 'x', currency: DE.currency }, DE.locale)).toBe('-');
  });

  it('reads the currency exponent from the currency, not the locale', () => {
    expect(exponentOf('AUD')).toBe(2);
    expect(exponentOf('JPY')).toBe(0);
  });

  it('formats percentages in the Market locale', () => {
    expect(percentOf(1250, AU.locale)).toBe('12.5');
    expect(percentOf(1250, DE.locale)).toBe('12.5');
    expect(percentChange('2280', '1000', AU.locale)).toBe('+128%');
    expect(percentChange('2280', '1000', DE.locale)).toBe('+128%');
    expect(percentChange('x', '1000', DE.locale)).toBeNull();
  });
});

describe('Intl format cache', () => {
  it('reuses a formatter per locale and options', () => {
    const options = { dateStyle: 'medium' } as const;
    expect(dateFormat('en-AU', options)).toBe(dateFormat('en-AU', options));
    expect(dateFormat('en-AU', options)).not.toBe(dateFormat('de-DE', options));
    const money = { style: 'currency', currency: 'AUD' } as const;
    expect(numberFormat('en-AU', money)).toBe(numberFormat('en-AU', money));
    expect(numberFormat('en-AU', money)).not.toBe(numberFormat('de-DE', money));
  });
});

describe('formatInstantInZone', () => {
  it('shows the holder zone with its short name, and falls back to UTC for an unknown zone', () => {
    const iso = '2026-10-09T13:30:00Z';
    expect(formatInstantInZone(iso, AU.locale, 'Australia/Brisbane')).toMatch(/11:30\s?pm AEST/i);
    expect(formatInstantInZone(iso, AU.locale, 'Mars/Olympus')).toBe(formatInstant(iso, AU.locale));
    expect(formatInstantInZone(null, AU.locale, 'UTC')).toBe('-');
  });
});

describe('an instant with its zone', () => {
  const at = '2026-12-25T09:52:00.000Z';

  it('is unchanged in English', () => {
    expect(formatInstantInZone(at, 'en-AU', 'Australia/Brisbane')).toBe(
      '25 Dec 2026, 7:52 pm AEST',
    );
    expect(formatInstantInZone(at, 'en-AU', 'Asia/Dubai')).toBe('25 Dec 2026, 1:52 pm GMT+4');
    expect(formatInstantInZone(at, 'en-AU', 'UTC')).toBe('25 Dec 2026, 9:52 am UTC');
    expect(timeOf(at, 'en-AU', 'Australia/Brisbane')).toBe('25 Dec 2026, 7:52 pm AEST');
    expect(dayAndTime(at, 'en-AU', 'Australia/Brisbane', true)).toEqual({
      day: '25 Dec 2026',
      time: '7:52 pm AEST',
    });
  });

  it('names the zone in the language, or in the English of the Market', () => {
    expect(formatInstantInZone(at, 'de-AU', 'Europe/Berlin')).toMatch(/ MEZ$/);
    expect(formatInstantInZone(at, 'fa-AU', 'Australia/Brisbane')).toMatch(/ AEST$/);
    expect(dayAndTime(at, 'fa-AU', 'Australia/Brisbane', true)?.day).toMatch(/^25 \S+ 2026$/);
    expect(dayAndTime(at, 'fa-AU', 'Nowhere/Land', true)?.time).toMatch(/UTC$/);
  });
});

describe('texts in a line', () => {
  it('lists names and lower-cases a label in English only', () => {
    expect(listText(['A', 'B', 'C'], 'en-AU')).toBe('A, B, C');
    expect(listText(['A', 'B', 'C'], 'de-AU')).toBe('A, B und C');
    // A Latin name between Persian ones keeps its place.
    expect(listText(['A', 'B'], 'fa-AU')).toBe('\u2068A\u2069 و \u2068B\u2069');
    expect(midSentenceStart('Courier changed', 'en-AU')).toBe('courier changed');
    expect(midSentenceStart('Kurier geändert', 'de-AU')).toBe('Kurier geändert');
    expect(midSentence('Paused', 'en-AU')).toBe('paused');
    expect(midSentence('Versand', 'de-AU')).toBe('Versand');
  });
});
