import { intlLocale, isLanguageCode, languageOf, numberLocale, pickText } from './language';

describe('pickText (ADR-0057 decision 4)', () => {
  const texts = { en: 'Dates', ar: 'تمر', fa: 'خرما' };

  it('returns the requested language when it has a text', () => {
    expect(pickText(texts, 'fa', 'en')).toBe('خرما');
  });

  it("falls back to the Market's default language", () => {
    expect(pickText({ en: 'Dates' }, 'fa', 'en')).toBe('Dates');
  });

  it('never falls back to the first key in sorted order', () => {
    // The old catalogue pick returned "ar" here, Arabic where English was expected.
    expect(pickText({ ar: 'تمر', fa: 'خرما' }, 'en', 'en')).toBeNull();
  });

  it('tries the language part of a region tag a client sends', () => {
    expect(pickText(texts, 'en-AU', 'ja')).toBe('Dates');
    expect(pickText({ 'en-AU': 'Exact' }, 'en-AU', 'en')).toBe('Exact');
  });

  it('treats a blank text as missing, so a buyer never gets an empty string', () => {
    expect(pickText({ fa: '  ', en: 'Dates' }, 'fa', 'en')).toBe('Dates');
    expect(pickText({ en: '' }, 'en', 'en')).toBeNull();
  });

  it('ignores values that are not strings and keys from the prototype', () => {
    expect(pickText({ fa: 3, en: 'Dates' }, 'fa', 'en')).toBe('Dates');
    expect(pickText({}, 'constructor', 'toString')).toBeNull();
  });

  it('answers null for no texts', () => {
    expect(pickText(null, 'en', 'en')).toBeNull();
    expect(pickText(undefined, 'en', 'en')).toBeNull();
  });
});

describe('the language tag helpers', () => {
  it('knows a bare language code from a region tag', () => {
    expect(isLanguageCode('en')).toBe(true);
    expect(isLanguageCode('fil')).toBe(true);
    expect(isLanguageCode('en-AU')).toBe(false);
    expect(isLanguageCode('EN')).toBe(false);
  });

  it('takes the language part of a tag', () => {
    expect(languageOf('en-AU')).toBe('en');
    expect(languageOf('fa')).toBe('fa');
    expect(languageOf('zh-Hant-TW')).toBe('zh');
  });

  it('writes numbers as 1,234,567.50 in every language, with the sign of the region', () => {
    const say = (locale: string) =>
      new Intl.NumberFormat(numberLocale(locale), { style: 'currency', currency: 'AUD' }).format(
        1_234_567.5,
      );
    for (const language of 'en fa ar zh hi ru it fil ms de el ko ja'.split(' ')) {
      expect(say(`${language}-AU`)).toBe('$1,234,567.50');
      expect(say(language)).toBe('A$1,234,567.50');
    }
    expect(say('de-DE')).toBe('A$1,234,567.50');
    expect(say('not a tag')).toBe('A$1,234,567.50');
  });

  it("builds the Intl tag from the language and the Market's country", () => {
    expect(intlLocale('en', 'AU')).toBe('en-AU');
    expect(intlLocale('fa', 'AU')).toBe('fa-AU');
    expect(intlLocale('ja', 'ZZ')).toBe('ja-ZZ');
    expect(intlLocale('en', 'not a region')).toBe('en');
  });
});
