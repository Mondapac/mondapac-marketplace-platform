import formatMessage from '@mondapac/ui/icu-messages-isolated';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config.ts';

// vitest.config.ts names next-intl's own formatter as next.config.ts does.

const say = (locale: string, message: string, values: Record<string, unknown>) =>
  formatMessage('key', message, values, {
    cache: { message: {} },
    formatters: {
      getNumberFormat: (...args: ConstructorParameters<typeof Intl.NumberFormat>) =>
        new Intl.NumberFormat(...args),
      getDateTimeFormat: (...args: ConstructorParameters<typeof Intl.DateTimeFormat>) =>
        new Intl.DateTimeFormat(...args),
      getPluralRules: (...args: ConstructorParameters<typeof Intl.PluralRules>) =>
        new Intl.PluralRules(...args),
    },
    locale,
  } as Parameters<typeof formatMessage>[3]);

describe('a text value inside a sentence of the admin panel', () => {
  it('is an island of its own direction on a right-to-left page', () => {
    expect(say('fa', 'ورود با {email}.', { email: 'a@west-end.example' })).toBe(
      'ورود با \u2068a@west-end.example\u2069.',
    );
  });

  it('stays as it is in a left-to-right language and in the language of the page', () => {
    expect(say('en-AU', 'By {name}.', { name: 'Ali' })).toBe('By Ali.');
    expect(say('de', 'Von {name}.', { name: 'Ali' })).toBe('Von Ali.');
    expect(say('fa', 'از {name}.', { name: 'سارا' })).toBe('از سارا.');
  });

  it('is said whole when the sentence itself is Latin', () => {
    expect(say('fa', 'Mondapac {name}', { name: 'Australia' })).toBe(
      '\u2068Mondapac \u2068Australia\u2069\u2069',
    );
  });

  it('turns an arrow round with the page, with values and without', () => {
    expect(say('fa', '{from} → {to}', { from: 'یک', to: 'دو' })).toBe('یک ← دو');
    expect(say('fa', 'اکنون → فایل', {})).toBe('اکنون ← فایل');
    expect(say('en-AU', '{from} → {to}', { from: '1', to: '2' })).toBe('1 → 2');
  });

  it('is one island in the direction of the page when it is values and signs alone', () => {
    const range = '\u2067\u206831 دسامبر\u2069 – \u20682 ژانویه\u2069\u2069';
    expect(say('fa', '{from} – {to}', { from: '31 دسامبر', to: '2 ژانویه' })).toBe(range);
    expect(say('fa', '{name}', { name: 'Ali 2' })).toBe('\u2068Ali 2\u2069');
    expect(say('en-AU', '{from} – {to}', { from: '31 Dec', to: '2 Jan' })).toBe('31 Dec – 2 Jan');
  });

  it('still chooses the words of a select, and counts', () => {
    expect(say('fa', '{state, select, open {باز} other {بسته}}', { state: 'open' })).toBe('باز');
    expect(say('fa', '{n, plural, other {# کالا}}', { n: 1200 })).toBe('1,200 کالا');
  });

  it('counts a number that came as text', () => {
    expect(say('fa', '{days, plural, other {# روز}}', { days: '30' })).toBe('30 روز');
    expect(say('fa', '{days, number} روز', { days: '30' })).toBe('30 روز');
  });

  it('keeps a sign with the number it stands before', () => {
    expect(say('fa', '+{count} مورد دیگر', { count: 3 })).toBe('\u2066+3\u2069 مورد دیگر');
    expect(say('fa', '+{n, number} مورد', { n: 1200 })).toBe('\u2066+1,200\u2069 مورد');
    expect(say('en-AU', '+{count} more', { count: 3 })).toBe('+3 more');
  });

  it('keeps a sign with the number it stands after', () => {
    expect(say('fa', '{where}: {age}+', { where: 'QLD', age: 18 })).toBe(
      '\u2067\u2068QLD\u2069: \u206618+\u2069\u2069',
    );
    expect(say('en-AU', '{where}: {age}+', { where: 'QLD', age: 18 })).toBe('QLD: 18+');
  });

  it('is what the panel is built with', () => {
    const aliases = nextConfig.turbopack?.resolveAlias as Record<string, string>;
    expect(aliases['use-intl/format-message']).toMatch(/icu-messages-isolated\.ts$/);
  });
});
