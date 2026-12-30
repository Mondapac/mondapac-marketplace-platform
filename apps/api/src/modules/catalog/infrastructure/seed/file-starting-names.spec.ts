import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { MarketId } from '@mondapac/shared-kernel';
import type { StartingName } from '../../application/ports/starting-names';
import { ISO_COUNTRIES, ORIGIN_ATTRIBUTE } from '../../domain/iso-countries';
import { CatalogSeedFileError, loadFileCatalogSeeds } from './file-catalog-seed';
import { FileStartingNamesSource } from './file-starting-names';

const HELD = ['food-diet', 'food-contains', 'food-may-contain', 'food-allergen-statement-complete'];
const AU = { marketId: 'AU' as MarketId };

describe('the checked-in names of the Australian catalog seed', () => {
  const names = new FileStartingNamesSource().forMarket(AU);
  const seed = loadFileCatalogSeeds();

  it('come in the four starting languages', () => {
    expect(names.map(({ language }) => language)).toEqual(['ar', 'fa', 'hi', 'zh']);
  });

  it('leave what a buyer with an allergy or a diet reads in English, for now', () => {
    for (const of of names) {
      for (const code of HELD) {
        expect([of.attributes.has(code), of.values.has(code)]).toEqual([false, false]);
      }
    }
  });

  // A change of the seed's English must come with its names: else the language cannot be published.
  it.each(names.map((of) => [of.language, of] as const))(
    'cover every seeded text in %s, for the English it has now',
    (_language, of) => {
      const want = (name: StartingName | undefined, english: string | null | undefined) =>
        expect({ english: name?.english, words: name?.text.trim() !== '' }).toEqual({
          english,
          words: true,
        });
      for (const category of seed.categories['AU']!) {
        const own = category.names.find(({ locale }) => locale === 'en')!;
        const name = of.categories.get(category.slug);
        want(name, own.name);
        expect(name!.description?.english).toBe(own.shortDescription);
      }
      for (const { code, names: own, options } of seed.attributes['AU']!.definitions) {
        if (HELD.includes(code)) continue;
        want(of.attributes.get(code), own['en']);
        for (const option of options) {
          want(of.values.get(code)?.get(option.code), option.labels['en']);
        }
      }
      for (const [country] of ISO_COUNTRIES) {
        want(of.values.get(ORIGIN_ATTRIBUTE)?.get(country), null);
      }
      want(of.values.get(ORIGIN_ATTRIBUTE)?.get('multiple'), null);
    },
  );

  it.each(names.map((of) => [of.language, of] as const))(
    'give no two values of an attribute one label in %s',
    (_language, of) => {
      for (const labels of of.values.values()) {
        const texts = [...labels.values()].map(({ text }) => text);
        expect(new Set(texts).size).toBe(texts.length);
      }
    },
  );
});

describe('a names file with a mistake', () => {
  let directory: string;
  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'names-'));
  });
  afterEach(() => rmSync(directory, { recursive: true }));

  const good = {
    market: 'AU',
    language: 'fa',
    model: 'm',
    run: 'r',
    categories: {},
    attributes: {},
    values: {},
    held: [],
    review: [],
  };

  it.each([
    ['is not JSON', 'AU.fa.json', '{'],
    ['is named for another language', 'AU.ar.json', JSON.stringify(good)],
    ['is named for another Market', 'NZ.fa.json', JSON.stringify(good)],
    ['has an unknown field', 'AU.fa.json', JSON.stringify({ ...good, more: 1 })],
  ])('stops the start-up when it %s', (_what, name, content) => {
    writeFileSync(path.join(directory, name), content);
    expect(() => new FileStartingNamesSource(directory)).toThrow(CatalogSeedFileError);
  });

  it('is not needed: a Market without one has no names', () => {
    expect(new FileStartingNamesSource(directory).forMarket(AU)).toEqual([]);
    expect(new FileStartingNamesSource(path.join(directory, 'none')).forMarket(AU)).toEqual([]);
  });
});
