import type { Problems } from './fields';
import type { MenuCategory } from './link-targets';
import {
  changedSearchSettings,
  parseSearchSettings,
  publicPopularSearches,
  readStoredSearchSettings,
  searchSettingsTexts,
} from './search-settings';

const FRESH = '01990000-0000-7000-8000-0000000000c1';
const MEAT = '01990000-0000-7000-8000-0000000000c2';
const word = (text: string) => ({ kind: 'word', text });
const category = (id: string) => ({ kind: 'category', id });

const parse = (popular: unknown) => {
  const problems: Problems = [];
  const settings = parseSearchSettings(problems, 'document', { popular });
  return { settings, problems };
};

describe('site search settings', () => {
  it('keeps words and categories in one order, with single spaces', () => {
    const { settings, problems } = parse([word('  lamb   chops '), category(FRESH), word('گوشت')]);
    expect(problems).toEqual([]);
    expect(settings).toEqual({
      popular: [word('lamb chops'), category(FRESH), word('گوشت')],
    });
    expect(parse([]).settings).toEqual({ popular: [] });
  });

  it.each([
    ['a one-letter word', [word('a')], 'popular[0].text', 'length'],
    ['a word over 40 characters', [word('x'.repeat(41))], 'popular[0].text', 'length'],
    ['an empty word', [word('  ')], 'popular[0].text', 'required'],
    ['markup', [word('<b>lamb')], 'popular[0].text', 'markup'],
    ['a hidden character', [word('la\u200emb')], 'popular[0].text', 'format'],
    ['a half-space inside a Latin word', [word('la\u200cmb')], 'popular[0].text', 'format'],
    ['a half-space at the end', [word('می\u200c')], 'popular[0].text', 'format'],
    ['two half-spaces in a row', [word('می\u200c\u200cخواهم')], 'popular[0].text', 'format'],
    [
      'the same Persian word with and without its half-space',
      [word('می\u200cخواهم'), word('میخواهم')],
      'popular[1]',
      'duplicate',
    ],
    ['signs only', [word('--')], 'popular[0].text', 'format'],
    ['the same word in another case', [word('Lamb'), word('lamb')], 'popular[1]', 'duplicate'],
    ['the same category', [category(FRESH), category(FRESH)], 'popular[1]', 'duplicate'],
    ['no category id', [category('fresh')], 'popular[0].id', 'format'],
    ['another kind', [{ kind: 'link', href: '/x' }], 'popular[0].kind', 'enum'],
    [
      'a field of the other kind',
      [{ ...word('lamb'), id: FRESH }],
      'popular[0].id',
      'unknown-field',
    ],
    ['more than 12', Array.from({ length: 13 }, (_, n) => word(`w${n}`)), 'popular', 'count'],
    ['no list', undefined, 'popular', 'required'],
  ])('refuses %s', (_name, popular, path, code) => {
    const { settings, problems } = parse(popular);
    expect(settings).toBeNull();
    expect(problems).toContainEqual({ path: `document.${path}`, code });
  });

  it('keeps the half-space of a Persian or Arabic word', () => {
    const { settings, problems } = parse([word('نان\u200cها'), word('کتاب\u200dخانه')]);
    expect(problems).toEqual([]);
    expect(settings).toEqual({ popular: [word('نان\u200cها'), word('کتاب\u200dخانه')] });
  });

  it('refuses a setting it does not know', () => {
    const problems: Problems = [];
    expect(parseSearchSettings(problems, 'document', { popular: [], synonyms: [] })).toBeNull();
    expect(problems).toEqual([{ path: 'document.synonyms', code: 'unknown-field' }]);
  });

  it('reads a stored document entry by entry and leaves out what no longer passes', () => {
    expect(
      readStoredSearchSettings({
        popular: [word('lamb'), { kind: 'word', text: 7 }, 'x', word('LAMB'), category(MEAT)],
      }),
    ).toEqual({ popular: [word('lamb'), category(MEAT)] });
    for (const damaged of [null, 'x', {}, { popular: 'x' }]) {
      expect(readStoredSearchSettings(damaged)).toEqual({ popular: [] });
    }
    const many = { popular: Array.from({ length: 20 }, (_, n) => word(`word ${n}`)) };
    expect(readStoredSearchSettings(many).popular).toHaveLength(12);
  });

  it('tells a change of order, text or kind from no change', () => {
    const a = readStoredSearchSettings({ popular: [word('lamb'), category(MEAT)] });
    const b = readStoredSearchSettings({ popular: [category(MEAT), word('lamb')] });
    const c = readStoredSearchSettings({ popular: [word('Lamb'), category(MEAT)] });
    expect(changedSearchSettings(a, a)).toEqual([]);
    expect(changedSearchSettings(a, b)).toEqual(['popular']);
    expect(changedSearchSettings(a, c)).toEqual(['popular']);
    expect(changedSearchSettings(a, { popular: [] })).toEqual(['popular']);
    expect(searchSettingsTexts(b)).toEqual({ 'popular[1].text': 'lamb' });
  });

  it('gives buyers the words and only the live categories, with their address', () => {
    const settings = readStoredSearchSettings({
      popular: [category(MEAT), word('lamb'), category(FRESH)],
    });
    const row = (id: string, slug: string, inMenu: boolean): MenuCategory => ({
      id,
      parentId: null,
      slug,
      name: slug.toUpperCase(),
      inMenu,
    });
    expect(
      publicPopularSearches(settings, [row(MEAT, 'meat', false), row(FRESH, 'fresh', true)]),
    ).toEqual([word('lamb'), { kind: 'category', name: 'FRESH', href: '/c/fresh' }]);
    // A deleted category, and a catalog that did not answer.
    expect(publicPopularSearches(settings, [])).toEqual([word('lamb')]);
    expect(publicPopularSearches(settings, null)).toEqual([word('lamb')]);
  });
});
