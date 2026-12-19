import type { Id } from '@mondapac/shared-kernel';
import { brandState } from '../../../../../test/support/catalog-brand-fakes';
import { rankBrandPicks } from './brand-pick';

// The ranking of the Brand field (brands v2 phase 4): the exact name or alias first, then names
// that start with the text, names with a word that starts with it, aliases holding it, the rest.

const brand = (n: number, name: string, aliases: string[] = []) => ({
  brand: brandState(`01990000-0000-7000-8000-${String(n).padStart(12, '0')}` as Id<'Brand'>, name),
  aliases,
});

describe('rankBrandPicks', () => {
  const rows = [
    brand(1, 'Golden Acme'),
    brand(2, 'Acme Tea'),
    brand(3, 'Fuji Foods', ['Acmeo']),
    brand(4, 'Bigacme'),
    brand(5, 'Acme'),
    brand(6, 'Zest', ['ACME']),
  ];

  it('puts the exact name and the exact alias first, then prefix, word, alias and the rest', () => {
    expect(rankBrandPicks(rows, 'acme', 10).map((item) => [item.name, item.matchedAlias])).toEqual([
      ['Acme', null],
      ['Zest', 'ACME'],
      ['Acme Tea', null],
      ['Golden Acme', null],
      ['Fuji Foods', 'Acmeo'],
      ['Bigacme', null],
    ]);
  });

  it('keeps the name order without a text, and the limit', () => {
    expect(rankBrandPicks(rows, null, 3).map((item) => item.name)).toEqual([
      'Acme',
      'Acme Tea',
      'Bigacme',
    ]);
  });
});
