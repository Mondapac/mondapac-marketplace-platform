import formatMessage from '@mondapac/ui/icu-messages';
import { panelMessageAliases, withPanelMessages } from '@mondapac/ui/panel-messages';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config.ts';

// Numbers inside translated texts, through next-intl's own message formatter (vitest.config.ts
// names it as next.config.ts does).

/** What next-intl hands over for one page. */
const page = () => ({
  cache: { message: {} },
  formatters: {
    getNumberFormat: (...args: ConstructorParameters<typeof Intl.NumberFormat>) =>
      new Intl.NumberFormat(...args),
    getDateTimeFormat: (...args: ConstructorParameters<typeof Intl.DateTimeFormat>) =>
      new Intl.DateTimeFormat(...args),
    getPluralRules: (...args: ConstructorParameters<typeof Intl.PluralRules>) =>
      new Intl.PluralRules(...args),
  },
  timeZone: 'UTC',
});
const say = (locale: string, message: string, values: Record<string, unknown>) =>
  formatMessage('key', message, values, { ...page(), locale });

const LANGUAGES = ['fa', 'ar', 'zh', 'hi', 'ru', 'it', 'fil', 'ms', 'de', 'el', 'ko', 'ja'];

describe('numbers inside translated texts', () => {
  it.each(['en-AU', ...LANGUAGES])('read 1,234,567 in %s, as an argument and as #', (locale) => {
    expect(say(locale, '{n, number}', { n: 1234567.5 })).toBe('1,234,567.5');
    expect(say(locale, '{n, plural, other {# x}}', { n: 1234567 })).toBe('1,234,567 x');
  });

  it("keep the language's own plural forms", () => {
    const orders = '{n, plural, one {# заказ} few {# заказа} many {# заказов} other {#}}';
    expect([1, 3, 1005].map((n) => say('ru', orders, { n }))).toEqual([
      '1 заказ',
      '3 заказа',
      '1,005 заказов',
    ]);
  });

  it('keep the sign in front in a right-to-left text', () => {
    expect(say('fa', 'تغییر {n, number}', { n: -5 })).toBe('تغییر \u2066-5\u2069');
  });

  it('write a date in the language with Latin digits', () => {
    const at = new Date('2026-12-25T10:45:00Z');
    expect(say('fa', '{at, date, medium}', { at })).toContain('25 دسامبر 2026');
    expect(say('en-AU', '{at, date, medium}', { at })).toBe('25 Dec 2026');
  });

  it('leave a text with rich parts and one without values as next-intl does', () => {
    expect(say('en-AU', 'Plain', {})).toBe('Plain');
    expect(formatMessage('key', 'As written', undefined, { ...page(), locale: 'fa' })).toBe(
      'As written',
    );
  });
});

describe('the panel configuration', () => {
  it('puts the formatter in place for both bundlers', () => {
    const app = path.resolve(import.meta.dirname, '../..');
    const aliases = panelMessageAliases(app);
    for (const file of Object.values(aliases)) expect(existsSync(file)).toBe(true);

    const config = withPanelMessages({ turbopack: { resolveAlias: { other: './x.ts' } } }, app);
    const turbo = config.turbopack.resolveAlias as Record<string, string>;
    expect(turbo['other']).toBe('./x.ts');
    for (const [name, file] of Object.entries(aliases)) {
      expect(turbo[name]).toMatch(/^\.\.?\//);
      expect(path.resolve(app, turbo[name] ?? '')).toBe(file);
    }
    const webpack = config as unknown as {
      webpack: (own: unknown, context: unknown) => { resolve: { alias: object } };
    };
    expect(webpack.webpack({ resolve: { alias: {} } }, {}).resolve.alias).toEqual(aliases);
  });

  it('is used by the panel', () => {
    expect(nextConfig.turbopack?.resolveAlias).toHaveProperty(['use-intl/format-message']);
  });
});
