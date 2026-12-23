import { describe, expect, it } from 'vitest';
import { exactTag, matchTags, normalizeTag, similarTags, type TagOption } from './tag-model.ts';

const tag = (id: string, name: string, slug = name.toLowerCase().replace(/\s+/gu, '-')) =>
  ({ id, name, slug }) satisfies TagOption;
const TAGS = [
  tag('1', 'Lamb'),
  tag('2', 'lamb recipes'),
  tag('3', 'Saffron'),
  tag('4', 'Eid'),
  tag('5', 'Café culture', 'cafe-culture'),
];

describe('blog editor tag rules', () => {
  it('normalises case, accents and spaces', () => {
    expect(normalizeTag('  Café   Culture ')).toBe('cafe culture');
  });

  it('matches every typed word in the name or address, starting matches first, picked left out', () => {
    expect(matchTags(TAGS, [], 'lam').map((t) => t.name)).toEqual(['Lamb', 'lamb recipes']);
    expect(matchTags(TAGS, ['1'], 'lam').map((t) => t.name)).toEqual(['lamb recipes']);
    expect(matchTags(TAGS, [], 'cafe').map((t) => t.name)).toEqual(['Café culture']);
    expect(matchTags(TAGS, [], 'recipes lamb').map((t) => t.name)).toEqual(['lamb recipes']);
    expect(matchTags(TAGS, [], '').map((t) => t.name)).toEqual([
      'Café culture',
      'Eid',
      'Lamb',
      'lamb recipes',
      'Saffron',
    ]);
  });

  it('finds the tag whose name is the text, case ignored', () => {
    expect(exactTag(TAGS, ' LAMB ')?.id).toBe('1');
    expect(exactTag(TAGS, 'lam')).toBeNull();
    expect(exactTag(TAGS, '  ')).toBeNull();
  });

  it('warns about tags with the same letters, a plural, or one name inside the other', () => {
    expect(similarTags(TAGS, 'lambs').map((t) => t.name)).toEqual(['Lamb', 'lamb recipes']);
    expect(similarTags(TAGS, 'Lamb-recipe').map((t) => t.name)).toEqual(['Lamb', 'lamb recipes']);
    expect(similarTags(TAGS, 'EID!').map((t) => t.name)).toEqual(['Eid']);
    // Short names only match exactly, so "Ei" is not taken for "Eid".
    expect(similarTags(TAGS, 'Ei')).toEqual([]);
    expect(similarTags(TAGS, 'Mint')).toEqual([]);
  });
});
