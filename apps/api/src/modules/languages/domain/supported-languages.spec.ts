import { isLanguageCode } from '@mondapac/shared-kernel';
import {
  PLURAL_CATEGORIES,
  SUPPORTED_LANGUAGE_CODES,
  SUPPORTED_LANGUAGES,
  supportedLanguage,
} from './supported-languages';

// The one list of languages (ADR-0057 decision 2, ADR-0068 decision 1): English and the twelve the
// owner chose on 25 Dec 2026, checked against the runtime's own language data.

describe('supported-language registry', () => {
  it('holds English and the twelve languages, once each, the same in both exports', () => {
    expect(SUPPORTED_LANGUAGES.map((entry) => entry.code)).toEqual([...SUPPORTED_LANGUAGE_CODES]);
    expect(SUPPORTED_LANGUAGE_CODES).toHaveLength(13);
    expect(new Set(SUPPORTED_LANGUAGE_CODES).size).toBe(13);
    expect(SUPPORTED_LANGUAGE_CODES.every((code) => isLanguageCode(code))).toBe(true);
  });

  it.each(SUPPORTED_LANGUAGES.map((entry) => [entry.code, entry] as const))(
    'agrees with the language data of the runtime for %s',
    (code, entry) => {
      const forms = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
      expect([...entry.pluralCategories].sort()).toEqual([...forms].sort());
      expect(
        PLURAL_CATEGORIES.filter((category) => entry.pluralCategories.includes(category)),
      ).toEqual(entry.pluralCategories);
      const script = new Intl.Locale(code).maximize().script;
      expect(entry.direction).toBe(script === 'Arab' ? 'rtl' : 'ltr');
      expect(new Intl.Locale(entry.htmlLang).language).toBe(code);
      expect(Intl.getCanonicalLocales(entry.htmlLang)).toEqual([entry.htmlLang]);
    },
  );

  it('names the script of Chinese for the browser: Simplified', () => {
    expect(supportedLanguage('zh')?.htmlLang).toBe('zh-Hans');
  });

  it('has Filipino as fil, with no second entry for Tagalog', () => {
    expect(supportedLanguage('fil')?.englishName).toBe('Filipino');
    expect(supportedLanguage('tl')).toBeNull();
  });

  it('keeps the languages whose claim words nobody has checked away from publishing', () => {
    expect(
      SUPPORTED_LANGUAGES.filter((entry) => entry.claimWordsCovered).map((entry) => entry.code),
    ).toEqual(['en', 'fa', 'ar', 'zh', 'hi']);
  });

  it('cannot be changed at run time', () => {
    for (const entry of SUPPORTED_LANGUAGES) {
      expect(Object.isFrozen(entry)).toBe(true);
      expect(Object.isFrozen(entry.pluralCategories)).toBe(true);
      expect(Object.isFrozen(entry.font)).toBe(true);
    }
  });
});
