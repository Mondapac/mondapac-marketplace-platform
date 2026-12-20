import { dietFactsViewOf, handledOnSite } from './diet-facts';
import type { FingerprintFacts } from './diet-review';

const facts = (overrides: Partial<FingerprintFacts> = {}): FingerprintFacts => ({
  diet: [],
  contains: [],
  mayContain: [],
  statementComplete: false,
  basis: null,
  nutrition: {},
  ingredients: 'Rice, salt',
  ...overrides,
});

const OFFERED = ['peanut', 'milk', 'egg', 'sesame', 'soy', 'gluten'];
const NOT_DRAWN = 9_999;
const NO_ROW = { openRow: false, latestDecision: null } as const;
const thresholds = { lowSugarMax: 5, lowSaltMax: 120, lowCarbMax: 5 };

const view = (input: Partial<Parameters<typeof dietFactsViewOf>[0]> = {}) =>
  dietFactsViewOf({
    facts: facts(),
    review: NO_ROW,
    sampleBucket: NOT_DRAWN,
    shopLevel: [],
    handling: 'SEALED_ORIGINAL',
    offeredAllergens: OFFERED,
    thresholds,
    ...input,
  });

describe('dietFacts view (diet and allergen DA2)', () => {
  it('answers "not recorded" for a product without food facts, never "free from"', () => {
    expect(view({ facts: facts({ ingredients: null }) })).toEqual({ recorded: false });
  });

  it('shows facts that need no review at once, with computed labels', () => {
    expect(
      view({
        facts: facts({
          diet: ['vegetarian'],
          contains: ['milk'],
          basis: 'per-100g',
          nutrition: { sugars: 2, sodium: 500, carbohydrate: 30 },
        }),
      }),
    ).toEqual({
      recorded: true,
      reviewed: true,
      contains: ['milk'],
      mayContain: [],
      statementComplete: false,
      freeFrom: [],
      diets: ['vegetarian', 'low-sugar'],
    });
  });

  it('hides permissive facts until reviewed, even before the intake ran, but shows the restrictive ones', () => {
    const complete = facts({ statementComplete: true, contains: ['milk'], diet: ['gluten-free'] });
    expect(view({ facts: complete })).toEqual({
      recorded: true,
      reviewed: false,
      contains: ['milk'],
      mayContain: [],
      statementComplete: false,
      freeFrom: [],
      diets: [],
    });
    expect(
      view({ facts: complete, review: { openRow: false, latestDecision: 'rejected' } }),
    ).toMatchObject({ reviewed: false, freeFrom: [] });
    expect(
      view({ facts: complete, review: { openRow: true, latestDecision: 'approved' } }),
    ).toMatchObject({ reviewed: false });
    expect(
      view({ facts: complete, review: { openRow: false, latestDecision: 'approved' } }),
    ).toEqual({
      recorded: true,
      reviewed: true,
      contains: ['milk'],
      mayContain: [],
      statementComplete: true,
      freeFrom: ['peanut', 'egg', 'sesame', 'soy', 'gluten'],
      diets: ['gluten-free'],
    });
  });

  it('counts a failed sample draw as drawn (fail closed)', () => {
    expect(view({ facts: facts({ diet: ['vegetarian'] }), sampleBucket: null })).toMatchObject({
      reviewed: false,
      diets: [],
    });
  });

  it('adds the shop level to "may contain" when handled on site, and takes it out of "free from"', () => {
    const approved = { openRow: false, latestDecision: 'approved' } as const;
    const complete = facts({ statementComplete: true, contains: ['milk'] });
    const fresh = view({
      facts: complete,
      review: approved,
      shopLevel: ['peanut', 'milk'],
      handling: 'FRESH',
    });
    expect(fresh).toMatchObject({
      contains: ['milk'],
      mayContain: ['peanut'],
      freeFrom: ['egg', 'sesame', 'soy', 'gluten'],
    });
    const sealed = view({ facts: complete, review: approved, shopLevel: ['peanut'] });
    expect(sealed).toMatchObject({
      mayContain: [],
      freeFrom: ['peanut', 'egg', 'sesame', 'soy', 'gluten'],
    });
    expect(handledOnSite(null)).toBe(true);
    expect(handledOnSite('PREPARED')).toBe(true);
    expect(handledOnSite('SEALED_ORIGINAL')).toBe(false);
  });

  it('keeps every known allergen in the restrictive lists, in the shared order', () => {
    expect(
      view({
        facts: facts({ contains: ['celery', 'soy', 'milk'], mayContain: ['mustard', 'egg'] }),
      }),
    ).toMatchObject({ contains: ['milk', 'soy', 'celery'], mayContain: ['egg', 'mustard'] });
  });

  it('gives no computed label when the thresholds are the safe ones', () => {
    expect(
      view({
        facts: facts({ basis: 'per-100g', nutrition: { sugars: 0, sodium: 0, carbohydrate: 0 } }),
        thresholds: { lowSugarMax: -1, lowSaltMax: -1, lowCarbMax: -1 },
      }),
    ).toMatchObject({ diets: [] });
  });
});
