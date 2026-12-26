import {
  marketOccasions,
  nameTaken,
  newOccasionKey,
  parseOccasionTerms,
  type MarketOccasion,
} from './occasion-list';

const TERMS = {
  name: ' Mother’s Day ',
  when: 'Second Sunday of May',
  categories: ['Gifts', 'Gifts', 'Sweets'],
  leadWeeks: 3,
  suggestedText: '',
  shown: true,
};
const template = (key: string) => ({ ...TERMS, key, name: key, overBy: '05-20' });
const stored = (key: string, change: Partial<MarketOccasion> = {}): MarketOccasion => ({
  ...TERMS,
  key,
  name: key,
  removed: false,
  version: 1,
  ...change,
});

describe('the occasions of a Market', () => {
  it('puts an admin’s row in place of its template and the added ones after them', () => {
    const list = marketOccasions(
      [template('easter'), template('nowruz')],
      [stored('mothers-day'), stored('nowruz', { shown: false, version: 4 })],
    );
    expect(list.map((one) => [one.key, one.shown, one.version])).toEqual([
      ['easter', true, 0],
      ['nowruz', false, 4],
      ['mothers-day', true, 1],
    ]);
    expect(list[0]).toMatchObject({ removed: false, overBy: '05-20' });
  });

  it('gives a new key from the name, never one used before', () => {
    expect(newOccasionKey('Mother’s Day', new Set())).toBe('mother-s-day');
    expect(newOccasionKey('Fête 2027', new Set())).toBe('fete-2027');
    expect(newOccasionKey('7 days', new Set())).toBe('days');
    expect(newOccasionKey('نوروز', new Set())).toBe('occasion');
    expect(newOccasionKey('Easter', new Set(['easter', 'easter-2']))).toBe('easter-3');
    expect(newOccasionKey('a'.repeat(60), new Set())).toMatch(/^[a-z][a-z0-9-]{0,39}$/);
  });

  it('knows a taken name in any case, but not its own or a removed one', () => {
    const list = [stored('Easter'), stored('Diwali', { removed: true })];
    expect(nameTaken('easter', list, null)).toBe(true);
    expect(nameTaken('easter', list, 'Easter')).toBe(false);
    expect(nameTaken('diwali', list, null)).toBe(false);
  });

  it('reads the terms, or names every wrong field', () => {
    expect(parseOccasionTerms(TERMS)).toEqual({
      ok: true,
      value: { ...TERMS, name: 'Mother’s Day', categories: ['Gifts', 'Sweets'] },
    });
    const codes = (change: object) => {
      const read = parseOccasionTerms({ ...TERMS, ...change });
      return read.ok ? [] : read.error.map(({ path, code }) => `${path}:${code}`);
    };
    expect(codes({ name: ' ', when: 'x'.repeat(121), suggestedText: 'a\nb' })).toEqual([
      'name:required',
      'when:length',
      'suggestedText:format',
    ]);
    expect(codes({ categories: ['ok', ''], leadWeeks: 27, shown: 'yes' })).toEqual([
      'categories.1:required',
      'leadWeeks:value',
      'shown:type',
    ]);
    expect(codes({ categories: Array(13).fill('x'), leadWeeks: 1.5 })).toEqual([
      'categories:too-many',
      'leadWeeks:value',
    ]);
    expect(codes({ name: undefined, categories: 'x' })).toEqual([
      'name:required',
      'categories:type',
    ]);
  });
});
