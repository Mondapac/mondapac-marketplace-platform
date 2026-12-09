import { checkTranslation } from '@mondapac/translation-kit';
import {
  icuLiteral,
  pageTextPrefix,
  plainOf,
  readMessage,
  spansFrom,
  spansMessage,
  type Span,
} from './page-texts';

describe('information page texts as translatable messages', () => {
  const tricky = "It's {not} <b>a tag</b> # and '' quotes";

  it('quotes any admin text so it is a valid message that reads back the same', () => {
    const message = icuLiteral(tricky);
    // The translation checks accept it as English, with no placeholder or tag to keep.
    expect(checkTranslation(message, 'متن', ['one', 'other'])).toEqual([]);
    expect(plainOf(message)).toBe(tricky);
  });

  it('keeps links as numbered tags a translator may move but not add, drop or re-point', () => {
    const english: Span[] = [
      { text: 'Read our' },
      { text: 'returns policy', href: '/help/returns' },
      { text: 'or' },
      { text: "the seller's page", href: 'https://example.com/x' },
      { text: '.' },
    ];
    const message = spansMessage(english);
    expect(message).toBe("Read our <l1>returns policy</l1> or <l3>the seller''s page</l3>.");
    expect(checkTranslation(message, '<l3>صفحه</l3> یا <l1>سیاست</l1>.', ['other'])).toEqual([]);
    expect(checkTranslation(message, '<l1>سیاست</l1>.', ['other'])).not.toEqual([]);
    expect(spansFrom('<l3>صفحه</l3> یا <l1>سیاست</l1>.', english)).toEqual([
      { text: 'صفحه', href: 'https://example.com/x' },
      { text: 'یا' },
      { text: 'سیاست', href: '/help/returns' },
      { text: '.' },
    ]);
    // A tag the English does not link, a placeholder or a broken tag keeps the English.
    expect(spansFrom('<l0>x</l0>', english)).toBeNull();
    expect(spansFrom('{name}', english)).toBeNull();
    expect(spansFrom('<l1>x', english)).toBeNull();
    expect(spansFrom('<l1>x</l3>', english)).toBeNull();
    expect(spansFrom('  ', english)).toBeNull();
  });

  it('reads quoting back as ICU does', () => {
    expect(readMessage("a '{b}' c''d '<'x'>'")).toEqual([{ text: "a {b} c'd <x>", tag: null }]);
    expect(readMessage('a < b')).toEqual([{ text: 'a < b', tag: null }]);
    expect(plainOf('<l0>x</l0>')).toBeNull();
  });

  it('puts a legal page under the legal prefix', () => {
    expect(pageTextPrefix('terms', true)).toBe('legal.terms.');
    expect(pageTextPrefix('help', false)).toBe('page.help.');
  });
});
