import type { Id } from '@mondapac/shared-kernel';
import { BrandSimilarityIndex, lettersApart, type BrandSpellings } from './brand-similarity';

const idOf = (n: number): Id<'Brand'> =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Brand'>;
const SELF = idOf(0xffff);

type Row = string | readonly [string, ...string[]];
/** Active brands, each a name or a name with its aliases. */
const brands = (...rows: readonly Row[]): BrandSpellings[] =>
  rows.map((row, index) => {
    const [name, ...aliases] = typeof row === 'string' ? ([row] as const) : row;
    return { id: idOf(index + 1), name, aliases };
  });

/** What `name` finds: "brand: why", with the letters apart and the alias when there is one. */
const find = (name: string, ...rows: readonly Row[]): string[] =>
  new BrandSimilarityIndex(brands(...rows))
    .similarTo(name, SELF)
    .map(
      (row) =>
        `${row.name}: ${row.similarity}` +
        (row.lettersApart === null ? '' : ` ${row.lettersApart}`) +
        (row.matchedAlias === null ? '' : ` (${row.matchedAlias})`),
    );

describe('brands similar to a name', () => {
  it('finds the brands of the design sample, the nearest first', () => {
    expect(find('Fuji Food', 'Fuji Mart', 'Al Noor Foods', 'Fuji Foods')).toEqual([
      'Fuji Foods: close-spelling 1',
      'Fuji Mart: same-start',
    ]);
  });

  it.each([
    ['FUJI-FOODS', 'Fuji Foods'],
    ['Fuji & Co', 'Fuji and Co.'],
    ['Cafe Rosa', 'Café Rosa'],
    ["Ali's Kitchen", 'Ali’s kitchen'],
    ['نُور', 'نور'],
    ['\u0643\u064a\u0643', '\u06a9\u06cc\u06a9'],
    ['\u0645\u0635\u0637\u0641\u0649', '\u0645\u0635\u0637\u0641\u06cc'],
  ])('reads %s and %s as the same name', (typed, name) => {
    expect(find(typed, name)).toEqual([`${name}: same-name`]);
  });

  it('keeps the vowel signs of other scripts apart', () => {
    expect(find('की', 'का')).toEqual([]);
  });

  it('allows one letter from four letters on and two from eight on', () => {
    expect(find('ABC', 'ABD')).toEqual([]);
    expect(find('Nora', 'Nura', 'Nuri')).toEqual(['Nura: close-spelling 1']);
    expect(find('Medinah', 'Madina')).toEqual([]);
    expect(find('Saffronia', 'Safronnia', 'Zaffronya', 'Zafronya')).toEqual([
      'Safronnia: close-spelling 2',
      'Zaffronya: close-spelling 2',
    ]);
    expect(find('Crescnet', 'Crescent')).toEqual(['Crescent: close-spelling 1']);
  });

  it('finds one word more or less, wherever it stands', () => {
    expect(find('Noor Foods', 'Al Noor Foods', 'Noor', 'Al Noor Foods Co')).toEqual([
      'Al Noor Foods: one-word',
      'Noor: one-word',
    ]);
    expect(find('Al Noor Foods', 'Noor Foods')).toEqual(['Noor Foods: one-word']);
  });

  it('finds the same first word or start only from four letters on', () => {
    expect(find('Al Fatah', 'Al Noor')).toEqual([]);
    expect(find('Golden Rice', 'Golden Crown Bakery', 'Goldentree')).toEqual([
      'Golden Crown Bakery: same-start',
    ]);
    expect(find('Goldentree Farms Pty', 'Golden')).toEqual(['Golden: same-start']);
  });

  it('names the alias that is nearer than the name, once per brand', () => {
    expect(find('Fuji Food', ['Tokyo Corner', 'Fuji Mart', 'Fuji Foods'])).toEqual([
      'Tokyo Corner: close-spelling 1 (Fuji Foods)',
    ]);
    expect(find('Fuji Food', ['Fuji Foods', 'FujiFood s'])).toEqual([
      'Fuji Foods: close-spelling 1',
    ]);
  });

  it('leaves out the brand itself and answers nothing for a name without letters', () => {
    const rows = brands('Fuji Foods', 'Fuji Food');
    const index = new BrandSimilarityIndex(rows);
    expect(index.similarTo('Fuji Food', rows[1]!.id).map((row) => row.name)).toEqual([
      'Fuji Foods',
    ]);
    expect(index.similarTo('---', SELF)).toEqual([]);
    expect(new BrandSimilarityIndex([]).similarTo('Fuji', SELF)).toEqual([]);
  });

  it('orders equals by name', () => {
    expect(find('Bondi', 'Bondi Tea', 'Bondi Pie')).toEqual([
      'Bondi Pie: one-word',
      'Bondi Tea: one-word',
    ]);
  });

  it('counts letters added, left out, changed and swapped', () => {
    const apart = (a: string, b: string, most = 5) => lettersApart([...a], [...b], most);
    expect(apart('', 'ab')).toBe(2);
    expect(apart('ab', 'ab')).toBe(0);
    expect(apart('ab', 'ba')).toBe(1);
    expect(apart('kitten', 'sitting')).toBe(3);
    expect(apart('kitten', 'sitting', 2)).toBeNull();
    expect(apart('abcdef', 'badcfe', 3)).toBe(3);
    expect(apart('abcdef', 'badcfe', 2)).toBeNull();
    expect(apart('xaby', 'xbay', 1)).toBe(1);
  });
});
