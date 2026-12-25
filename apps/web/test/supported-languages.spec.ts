import { PLATFORM_LANGUAGES } from '@mondapac/ui/languages';
import { describe, expect, it } from 'vitest';
import {
  localeParam,
  directionOf,
  languageTag,
  requestLocale,
  resolveLocale,
} from '../src/i18n/locale.ts';
import { languageLabel, registryDirection, siteLanguage } from '../src/i18n/supported-languages.ts';

describe('the languages the site can show', () => {
  it('keeps the labels of English, Persian and Arabic, and names the new ones the same way', () => {
    expect(['en', 'fa', 'ar', 'zh', 'fil', 'de'].map(languageLabel)).toEqual([
      'English',
      'فارسی (Persian)',
      'العربية (Arabic)',
      '简体中文 (Chinese, Simplified)',
      'Filipino',
      'Deutsch (German)',
    ]);
    expect(languageLabel('xx')).toBe('xx');
    expect(languageLabel('constructor')).toBe('constructor');
    expect(siteLanguage('toString')).toBeNull();
    expect(registryDirection('xx')).toBeNull();
  });

  it('shows the second line of the turned-off notice only where a person wrote it', () => {
    expect(siteLanguage('fa')?.withdrawn).toBe('فارسی دیگر در دسترس نیست.');
    expect(siteLanguage('ar')?.withdrawn).toBe('العربية لم تعد متاحة.');
    expect(siteLanguage('fil')?.withdrawn).toBeNull();
  });

  it.each(PLATFORM_LANGUAGES.map((entry) => [entry.code, entry.direction] as const))(
    'serves %s from the profile to the page and the API under the same bare code',
    (code, direction) => {
      expect(resolveLocale(code, ['en', code])).toBe(code);
      const locale = requestLocale(code, 'AU');
      expect(languageTag(locale)).toBe(code);
      expect(directionOf(locale)).toBe(direction);
      expect(localeParam(locale)).toBe(code === 'en' ? '' : `locale=${code}`);
    },
  );
});
