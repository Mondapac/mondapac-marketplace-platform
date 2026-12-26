import { describe, expect, it } from 'vitest';
import { andText, languageLabel, languageName, listText, partsText } from './intl.ts';

/** A text without the marks that keep names whole. */
const bare = (text: string) => text.replace(/[\u200e\u200f\u2066-\u2069]/g, '');

describe('the words of the panel in the language of the page', () => {
  it('joins short facts, each an island, and the whole an island on a right-to-left page', () => {
    expect(partsText(['a', 'b'], 'en-AU')).toBe('a · b');
    expect(partsText(['a', 'b'], 'de', ' › ')).toBe('a › b');
    expect(partsText(['Eid', '15%'], 'fa')).toBe('\u2067\u2068Eid\u2069 · \u206815%\u2069\u2069');
    expect(partsText(['Eid'], 'fa')).toBe('\u2068Eid\u2069');
    expect(partsText([], 'fa')).toBe('');
  });

  it('writes a comma as the language does', () => {
    expect(partsText(['11:00', 'John'], 'en-AU', ', ')).toBe('11:00, John');
    expect(bare(partsText(['11:00', 'John'], 'fa', ', '))).toBe('11:00، John');
  });

  it('lists names with and without "and"', () => {
    expect(listText(['a', 'b', 'c'], 'en-AU')).toBe('a, b, c');
    expect(andText(['a', 'b', 'c'], 'en-AU')).toBe('a, b and c');
    expect(andText(['a', 'b', 'c'], 'de')).toBe('a, b und c');
    expect(bare(andText(['a', 'b'], 'fa'))).toBe('a و b');
  });

  it("names a language: the registry's name in English, the page's own elsewhere", () => {
    const chinese = { code: 'zh', englishName: 'Chinese (Simplified)' };
    expect(languageLabel(chinese, 'en-AU')).toBe('Chinese (Simplified)');
    expect(languageLabel({ code: 'fa' }, 'en-AU')).toBe('Persian');
    expect(languageLabel({ code: 'fa', englishName: 'Persian' }, 'de')).toBe('Persisch');
    expect(languageName('fa', 'fa')).toBe('فارسی');
  });
});
