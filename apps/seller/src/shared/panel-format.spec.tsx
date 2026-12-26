// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { languageName } from './intl.ts';
import { localizedEntry } from './localized.ts';
import { usePanelFormat } from './use-panel-format.ts';

afterEach(cleanup);

const formatIn = (locale: string) =>
  renderHook(() => usePanelFormat(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <NextIntlClientProvider locale={locale} timeZone="Australia/Brisbane" messages={{}}>
        {children}
      </NextIntlClientProvider>
    ),
  }).result.current;

describe('usePanelFormat', () => {
  const NOW = new Date('2026-12-25T20:00:00Z');
  const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);

  it("writes dates in the page's zone and language, with Latin digits and Gregorian months", () => {
    expect(formatIn('en-AU').dateTime(NOW, { dateStyle: 'medium' })).toBe('26 Dec 2026');
    expect(formatIn('fa-AU').dateTime(NOW, { dateStyle: 'medium' })).toMatch(/^26 دسامبر 2026$/u);
    expect(formatIn('en-AU').dateTime(NOW, { dateStyle: 'medium', timeZone: 'UTC' })).toBe(
      '25 Dec 2026',
    );
  });

  it.each([
    [20, '20 seconds ago'],
    [100, '2 minutes ago'],
    [3 * 3600, '3 hours ago'],
    [0, 'now'],
    [86_400, '1 day ago'],
    [8 * 86_400, '1 week ago'],
    [400 * 86_400, '1 year ago'],
  ])('says how long ago as before: %i s', (seconds, text) => {
    expect(formatIn('en-AU').relativeTime(ago(seconds), NOW)).toBe(text);
  });

  it('joins a list in the language', () => {
    expect(formatIn('fa-AU').list(['a', 'b'], { type: 'conjunction' })).toBe('a و b');
  });
});

describe('localizedEntry', () => {
  it.each([
    [{ en: 'Food', fa: 'غذا', 'en-AU': 'Tucker' }, 'en-AU', 'en-AU'],
    [{ en: 'Food', fa: 'غذا' }, 'fa-AU', 'fa'],
    [{ ms: 'Makanan', 'zh-Hans': '食物' }, 'zh-Hans-AU', 'zh-Hans'],
    [{ ms: 'Makanan', 'en-AU': 'Food' }, 'fa-AU', 'en-AU'],
    [{ ms: 'Makanan' }, 'fa-AU', 'ms'],
  ])('of %j for %s is %s', (texts, locale, found) => {
    expect(localizedEntry(texts as Record<string, string>, locale)?.locale).toBe(found);
  });

  it('is null when there is none', () => {
    expect(localizedEntry({}, 'fa')).toBeNull();
    expect(localizedEntry(undefined, 'fa')).toBeNull();
  });
});

it('names a language for the reader, and a code nobody knows by itself', () => {
  expect(languageName('ja', 'en-AU')).toBe('Japanese');
  expect(languageName('ja', 'fa-AU')).toBe('ژاپنی');
  expect(languageName('not a code', 'en-AU')).toBe('not a code');
});
