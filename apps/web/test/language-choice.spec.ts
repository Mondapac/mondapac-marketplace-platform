// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LANGUAGE_COOKIE,
  forgetLanguageChoice,
  languageChoiceOf,
  offeredLanguages,
  pickerRows,
  saveLanguageChoice,
} from '../src/i18n/language-choice.ts';

/** The browser's cookie jar; `blocked` keeps nothing. */
function jar(blocked = false) {
  const kept = new Map<string, string>();
  const written: string[] = [];
  vi.spyOn(document, 'cookie', 'get').mockImplementation(() =>
    [...kept].map(([name, value]) => `${name}=${value}`).join('; '),
  );
  vi.spyOn(document, 'cookie', 'set').mockImplementation((line) => {
    written.push(line);
    if (blocked) return;
    const [name, value] = line.split(';')[0]!.split('=') as [string, string];
    if (/Max-Age=0/u.test(line)) kept.delete(name);
    else kept.set(name, value);
  });
  return { kept, written };
}
afterEach(() => {
  vi.restoreAllMocks();
});

describe('the language cookie of a guest', () => {
  it('reads only a bare language code', () => {
    expect(languageChoiceOf('fa')).toBe('fa');
    expect(languageChoiceOf('fil')).toBe('fil');
    for (const value of [undefined, '', 'FA', 'fa-IR', '../fa', 'fa;x', '<b>', 'fa fa'])
      expect(languageChoiceOf(value)).toBeNull();
  });

  it('is kept for a year on the whole site, over HTTPS, and holds the code alone', () => {
    const { written } = jar();
    expect(saveLanguageChoice('fa', 'en')).toBe(true);
    expect(written).toEqual(['sf-language=fa; Path=/; Max-Age=31536000; SameSite=Lax; Secure']);
  });

  it('is removed by choosing the default language and by forgetting', () => {
    const { kept } = jar();
    saveLanguageChoice('fa', 'en');
    expect(saveLanguageChoice('en', 'en')).toBe(true);
    expect(kept.has(LANGUAGE_COOKIE)).toBe(false);
    saveLanguageChoice('ar', 'en');
    forgetLanguageChoice();
    expect(kept.has(LANGUAGE_COOKIE)).toBe(false);
  });

  it('says when the browser keeps no cookies', () => {
    jar(true);
    expect(saveLanguageChoice('fa', 'en')).toBe(false);
  });
});

describe('the languages of the picker', () => {
  it('lists the ticked ones that are still published, and none when only one is left', () => {
    expect(offeredLanguages(['en', 'fa', 'ar'], ['en', 'ar', 'ko'])).toEqual(['en', 'ar']);
    expect(offeredLanguages(['en', 'fa'], ['en', 'ko'])).toEqual([]);
    expect(offeredLanguages([], ['en', 'fa'])).toEqual([]);
  });

  it("adds a signed-in buyer's own language that is not ticked, never a picker by itself", () => {
    expect(pickerRows(['en', 'ar'], 'fa')).toEqual(['en', 'ar', 'fa']);
    expect(pickerRows(['en', 'ar'], 'ar')).toEqual(['en', 'ar']);
    expect(pickerRows([], 'fa')).toEqual([]);
  });
});
