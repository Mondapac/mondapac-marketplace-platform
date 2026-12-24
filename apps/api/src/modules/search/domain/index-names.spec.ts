import type { Id } from '@mondapac/shared-kernel';
import {
  categoryKeywordsOf,
  categoryNamesOf,
  composeSearchText,
  MAX_NAME_WORDS_CHARS,
  MAX_SEARCH_TEXT_CHARS,
  MIN_TOPIC_WORDS_CHARS,
} from './index-names';
import type { NamedCategory } from './scope-counts';

const cat = (n: number) =>
  `00000000-0000-7000-8000-${String(n).padStart(12, '0')}` as Id<'Category'>;
const tree: NamedCategory[] = [
  { id: cat(1), parentId: null, name: 'Meat' },
  { id: cat(2), parentId: cat(1), name: 'Beef' },
  { id: cat(3), parentId: cat(2), name: 'Mince' },
  { id: cat(4), parentId: null, name: 'Pantry' },
];

describe('categoryNamesOf', () => {
  it('names the category and every level above it, once', () => {
    expect(categoryNamesOf([cat(3)], tree)).toBe('Mince Beef Meat');
    expect(categoryNamesOf([cat(3), cat(2), cat(4)], tree)).toBe('Mince Beef Meat Pantry');
  });
  it('skips a category the tree does not hold', () => {
    expect(categoryNamesOf([cat(9)], tree)).toBe('');
  });
});

describe('categoryKeywordsOf', () => {
  const words = new Map([
    [cat(1), ['protein']],
    [cat(2), ['Steak']],
    [cat(3), ['ground beef', 'steak', ' ']],
    [cat(4), ['cupboard']],
    [cat(9), ['hidden']],
  ]);
  it("takes the product's own categories first, then their parents, each keyword once", () => {
    expect(categoryKeywordsOf([cat(3), cat(4)], tree, words)).toEqual([
      'ground beef',
      'steak',
      'cupboard',
      'protein',
    ]);
  });
  it('gives nothing for a category the live tree does not hold', () => {
    expect(categoryKeywordsOf([cat(9)], tree, words)).toEqual([]);
  });
});

describe('composeSearchText', () => {
  it('puts the category keywords between the names and the attribute words', () => {
    expect(composeSearchText('halal', 'Store', 'Mince', ['keema', 'ground beef'])).toBe(
      'Store Mince keema ground beef halal',
    );
    expect(composeSearchText('', null, '', ['keema'])).toBe('keema');
  });
  it('gives the keywords only the room the names leave, whole keywords only', () => {
    const names = 'n'.repeat(MAX_NAME_WORDS_CHARS - 10);
    expect(composeSearchText('attr', null, names, ['too long to fit', 'fits', 'more'])).toBe(
      `${names} fits more attr`,
    );
    const full = 'n'.repeat(MAX_NAME_WORDS_CHARS);
    expect(composeSearchText('attr', null, full, ['x'])).toBe(`${full} attr`);
  });
  it('keeps the attribute words their room however many keywords there are', () => {
    const many = Array.from({ length: 200 }, (_, n) => `keyword-${n}`);
    const text = composeSearchText('w'.repeat(1250), 'Store', 'Cat', many)!;
    expect(text.endsWith(` ${'w'.repeat(1250)}`)).toBe(true);
    expect([...text].length).toBeLessThanOrEqual(MAX_SEARCH_TEXT_CHARS);
  });
  it('puts the tag words after the category keywords and before the attribute words, once', () => {
    expect(
      composeSearchText('halal', 'Store', 'Mince', ['keema'], ['BBQ', 'Keema', 'barbecue', 'bbq']),
    ).toBe('Store Mince keema BBQ barbecue halal');
    expect(composeSearchText('', null, '', [], ['BBQ'])).toBe('BBQ');
  });
  it('keeps room for the tag words however many keywords the categories have', () => {
    const many = Array.from({ length: 80 }, (_, n) => `keyword-number-${n}`);
    const tags = Array.from({ length: 5 }, (_, n) => `${n}`.repeat(39));
    const text = composeSearchText('attr', 'Store', 'Mince', many, tags)!;
    expect(tags.join(' ').length).toBeLessThan(MIN_TOPIC_WORDS_CHARS);
    expect(text).toContain(` ${tags.join(' ')} attr`);
    expect([...text].length).toBeLessThanOrEqual(MAX_NAME_WORDS_CHARS + ' attr'.length);
  });
  it('leaves out a tag word that does not fit, whole, and never a name', () => {
    const names = 'n'.repeat(MAX_NAME_WORDS_CHARS - 10);
    expect(composeSearchText('attr', null, names, [], ['too long to fit', 'fits'])).toBe(
      `${names} fits attr`,
    );
  });
  it('puts the store and category names before the attribute words', () => {
    expect(composeSearchText('halal Australia', "Ali's Butcher", 'Mince Beef')).toBe(
      "Ali's Butcher Mince Beef halal Australia",
    );
  });
  it('is null when there is nothing to search', () => {
    expect(composeSearchText('', null, '')).toBeNull();
  });
  it('never exceeds the column limit and keeps the names when the attribute words are long', () => {
    const text = composeSearchText('w '.repeat(3000), 'Store', 'Cat');
    expect(text).not.toBeNull();
    expect([...text!].length).toBeLessThanOrEqual(MAX_SEARCH_TEXT_CHARS);
    expect(text!.startsWith('Store Cat w')).toBe(true);
  });
});
