// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import formatMessage from '@mondapac/ui/icu-messages';
import { PLATFORM_LANGUAGES } from '@mondapac/ui/languages';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import nextConfig from '../next.config.ts';
import { stripeLocale, useStripeCard } from '../src/checkout/stripe-card.ts';
import { formatInstantDay } from '../src/format/instant.ts';
import { formatMoney } from '../src/format/money.ts';
import { formatBps, formatNumber } from '../src/format/number.ts';
import { maxBodies } from '../src/i18n/catalogue-source.ts';
import { fontClassNames } from '../src/i18n/fonts.ts';
import { directionOf, htmlLang, lowerInSentence, requestLocale } from '../src/i18n/locale.ts';

// The site in every language of the registry (translation plan, PR 3.1).

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const CODES = PLATFORM_LANGUAGES.map((entry) => entry.code);
/** The locale of a request, as next-intl hands it to a page of the Australian Market. */
const page = (code: string) => requestLocale(code, 'AU');
/** What an RTL page adds around a value with a sign: one left-to-right island. */
const island = (code: string, text: string) =>
  directionOf(code) === 'rtl' ? `\u2066${text}\u2069` : text;

describe('one number format', () => {
  it.each(CODES)('writes 1,234,567.50 in %s', (code) => {
    const locale = page(code);
    const aud = (amount: number) => ({ amount, currency: 'AUD' });
    expect(formatNumber(1_234_567.5, locale, { minimumFractionDigits: 2 })).toBe('1,234,567.50');
    expect(formatMoney(aud(123_456_750), locale)).toBe(island(code, 'A$1,234,567.50'));
    expect(formatMoney(aud(100_000), locale, { whole: true })).toBe(island(code, 'A$1,000'));
    expect(formatMoney(aud(1_050), locale, { whole: true })).toBe(island(code, 'A$10.50'));
    expect(formatMoney({ amount: 1500, currency: 'JPY' }, locale)).toBe(island(code, '¥1,500'));
    expect(formatBps(1250, locale)).toBe(island(code, '12.5%'));
  });

  it.each(CODES)('writes the numbers inside a translated text the same way in %s', (code) => {
    const formatters = {
      getNumberFormat: (...args: ConstructorParameters<typeof Intl.NumberFormat>) =>
        new Intl.NumberFormat(...args),
      getDateTimeFormat: (...args: ConstructorParameters<typeof Intl.DateTimeFormat>) =>
        new Intl.DateTimeFormat(...args),
      getPluralRules: (...args: ConstructorParameters<typeof Intl.PluralRules>) =>
        new Intl.PluralRules(...args),
    };
    const options = { cache: { message: {} }, formatters, timeZone: 'UTC', locale: page(code) };
    const say = (text: string, n: number) => formatMessage('key', text, { n }, options);
    expect(say('{n, number}', 1_234_567.5)).toBe('1,234,567.5');
    expect(say('{n, plural, other {# x}}', 1_234_567)).toBe('1,234,567 x');
  });

  it('is the only way the source writes numbers', () => {
    // Asking `Intl` how many decimals a currency has is not writing a number.
    const own = readdirSync('src', { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) => {
        const text = readFileSync(`src/${file}`, 'utf8').replaceAll(
          /new Intl\.NumberFormat\('en', \{ style: 'currency', currency[^}]*\}\)\s*\.?resolvedOptions/gu,
          '',
        );
        return /new Intl\.NumberFormat|\buseFormatter\b|\bgetFormatter\b/.test(text);
      });
    expect(own).toEqual([]);
  });

  it('is built into the site, not only into this test', () => {
    expect(nextConfig.turbopack?.resolveAlias).toHaveProperty(['use-intl/format-message']);
  });

  it.each(CODES)('writes a date with Latin digits of the Gregorian calendar in %s', (code) => {
    const day = formatInstantDay('2026-12-25T10:00:00Z', page(code), true, 'UTC');
    expect(day).toMatch(/2026/);
    expect(day).toMatch(/25/);
    expect(day).not.toMatch(/[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F]/u);
  });
});

describe('the page of a language', () => {
  it('names Simplified Chinese on <html>, and every other language by its code', () => {
    expect(htmlLang(page('zh'))).toBe('zh-Hans');
    expect(CODES.filter((code) => code !== 'zh').map((code) => htmlLang(page(code)))).toEqual(
      CODES.filter((code) => code !== 'zh'),
    );
  });

  it('carries the font of its own script and no other', () => {
    const brand = 'figtree-var jakarta-var';
    const script: Record<string, string> = {
      fa: 'vazirmatn-var',
      ar: 'noto-arabic-var',
      hi: 'noto-devanagari-var',
      ru: 'noto-cyrillic-var',
      el: 'noto-greek-var',
    };
    for (const { code, font } of PLATFORM_LANGUAGES) {
      // A language the registry gives a font file must have one here.
      expect(font.source === 'file').toBe(code in script);
      expect(fontClassNames(htmlLang(code))).toBe(
        code in script ? `${brand} ${script[code]}` : brand,
      );
    }
  });

  it('puts the script font before the brand fonts, whose Arial stand-in has those letters too', () => {
    const css = readFileSync('app/globals.css', 'utf8');
    expect(css).toMatch(/--sf-font-body: var\(--sf-script-font\), var\(--sf-body-font\)/);
    const source = readFileSync('src/i18n/fonts.ts', 'utf8');
    const blocks = source.split('localFont({').slice(1);
    const scripts = blocks.filter((block) => /-(arabic|devanagari|cyrillic|greek)-400/.test(block));
    expect(scripts).toHaveLength(8);
    for (const block of scripts) {
      expect(block).toContain('adjustFontFallback: false');
      expect(block).toContain("prop: 'unicode-range'");
      expect(block).toContain('preload: false');
    }
  });

  it('keeps the capital of a German noun inside a sentence', () => {
    expect(lowerInSentence('Milch', page('de'))).toBe('Milch');
    expect(lowerInSentence('Milk', page('en'))).toBe('milk');
    expect(lowerInSentence('Молоко', page('ru'))).toBe('молоко');
  });

  it('has room in memory for two versions of every language of every Market', () => {
    const host = (marketId: string, name: string) => ({ host: name, marketId });
    const config = (hosts: unknown[]) => ({ hosts }) as unknown as Parameters<typeof maxBodies>[0];
    expect(maxBodies(config([host('AU', 'a.test'), host('AU', 'b.test')]))).toBe(CODES.length * 2);
    expect(maxBodies(config([host('AU', 'a.test'), host('NZ', 'b.test')]))).toBe(CODES.length * 4);
  });
});

describe('the card fields', () => {
  it("speak the page's language where Stripe has it, English otherwise", () => {
    for (const { code, stripeCardSupported } of PLATFORM_LANGUAGES)
      expect(stripeLocale(page(code))).toBe(stripeCardSupported ? code : 'en');
    expect(stripeLocale(page('fa'))).toBe('en');
    expect(stripeLocale(page('hi'))).toBe('en');
    expect(stripeLocale('xx')).toBe('en');
  });

  it('hand that language to Stripe, never leaving it to the browser', async () => {
    const element = { mount: vi.fn(), destroy: vi.fn(), focus: vi.fn(), on: vi.fn() };
    const elements = vi.fn<(options: Record<string, unknown>) => object>(() => ({
      create: () => element,
      update: vi.fn(),
      submit: vi.fn(),
    }));
    vi.stubGlobal('Stripe', () => ({ elements }));
    const keys = { publishableKey: 'pk_test_x', paymentMethodConfiguration: 'pmc_x' };
    const total = { amount: 1000, currency: 'AUD' };
    for (const [code, expected] of [
      ['en', 'en'],
      ['de', 'de'],
      ['hi', 'en'],
    ] as const) {
      elements.mockClear();
      const { unmount } = renderHook(() => {
        const card = useStripeCard(keys, total, page(code));
        // The tile the fields mount into.
        (card.target as { current: HTMLDivElement | null }).current ??=
          document.createElement('div');
        return card;
      });
      await waitFor(() => expect(elements).toHaveBeenCalled());
      expect(elements.mock.calls[0]?.[0]).toMatchObject({ locale: expected });
      unmount();
    }
  });
});
