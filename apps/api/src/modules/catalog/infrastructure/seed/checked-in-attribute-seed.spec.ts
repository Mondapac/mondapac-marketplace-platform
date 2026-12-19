import { testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  AttributeSeedError,
  CheckedInAttributeSeed,
  assertAttributeSeed,
} from './checked-in-attribute-seed';
import { loadFileCatalogSeeds } from './file-catalog-seed';
import { foodFactsDefinitions } from './food-facts.seed';
import { FOOD_FACTS_ATTRIBUTES } from '../../domain/food-facts';
import { ZZ_ATTRIBUTE_DEFINITIONS, ZZ_ATTRIBUTE_FAMILIES } from './zz.attributes.seed';

describe('the checked-in attribute seed', () => {
  it('gives the fixture and the launch Market their lists and every other Market empty ones', () => {
    const seed = new CheckedInAttributeSeed();
    expect(seed.definitions(testMarketContext('ZZ', 'default'))).toBe(ZZ_ATTRIBUTE_DEFINITIONS);
    expect(seed.families(testMarketContext('ZZ', 'default'))).toBe(ZZ_ATTRIBUTE_FAMILIES);
    expect(seed.definitions(testMarketContext('AU', 'default')).length).toBeGreaterThan(0);
    expect(seed.families(testMarketContext('AU', 'default')).length).toBeGreaterThan(0);
    expect(seed.definitions(testMarketContext('NZ', 'default'))).toEqual([]);
    expect(seed.families(testMarketContext('NZ', 'default'))).toEqual([]);
  });

  it('accepts the fixture seed', () => {
    expect(() =>
      assertAttributeSeed({
        definitions: ZZ_ATTRIBUTE_DEFINITIONS,
        families: ZZ_ATTRIBUTE_FAMILIES,
      }),
    ).not.toThrow();
  });

  it('refuses a repeated code, a repeated family and a family naming an unknown attribute', () => {
    const [first] = ZZ_ATTRIBUTE_DEFINITIONS;
    expect(() => assertAttributeSeed({ definitions: [first!, first!], families: [] })).toThrow(
      AttributeSeedError,
    );
    const [family] = ZZ_ATTRIBUTE_FAMILIES;
    expect(() =>
      assertAttributeSeed({ definitions: ZZ_ATTRIBUTE_DEFINITIONS, families: [family!, family!] }),
    ).toThrow(AttributeSeedError);
    expect(() => assertAttributeSeed({ definitions: [first!], families: [family!] })).toThrow(
      AttributeSeedError,
    );
  });

  it('lists the Food facts attributes in the Australian seed exactly as the builder makes them', () => {
    const au = loadFileCatalogSeeds().attributes['AU']!.definitions;
    const food = au.filter((definition) => FOOD_FACTS_ATTRIBUTES.includes(definition.code));
    const contains = food.find((definition) => definition.code === 'food-contains')!;
    const allergens = contains.options.map((option) => option.code);
    expect(food).toEqual(foodFactsDefinitions(allergens, (en) => ({ en })));
    expect(food.map((definition) => definition.code).sort()).toEqual(
      [...FOOD_FACTS_ATTRIBUTES].sort(),
    );
  });

  it('offers the FSANZ allergens in Australia (no celery, no mustard, nuts named one by one)', () => {
    const au = loadFileCatalogSeeds().attributes['AU']!.definitions;
    const codes = au
      .find((definition) => definition.code === 'food-contains')!
      .options.map((option) => option.code);
    expect(codes).not.toContain('celery');
    expect(codes).not.toContain('mustard');
    expect(codes).toEqual(
      expect.arrayContaining(['peanut', 'almond', 'cashew', 'wheat', 'gluten']),
    );
    const zz = ZZ_ATTRIBUTE_DEFINITIONS.find((definition) => definition.code === 'food-contains')!;
    expect(zz.options.map((option) => option.code)).toContain('celery');
  });
});
