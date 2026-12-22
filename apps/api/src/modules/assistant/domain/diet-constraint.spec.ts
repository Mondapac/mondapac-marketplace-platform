import { money } from '@mondapac/shared-kernel';
import { TEST_MARKET_IDS } from '../../../../test/support/test-config';
import {
  applyDietConstraint,
  dietConstraintOf,
  dietFitOf,
  type DietConstraint,
  type DietFacts,
} from './diet-constraint';
import type { BasketCandidate } from './plan-basket';
import { planBasket } from './plan-basket';

const reviewed = (fields: Partial<Extract<DietFacts, { recorded: true }>> = {}): DietFacts => ({
  recorded: true,
  reviewed: true,
  contains: [],
  mayContain: [],
  statementComplete: true,
  freeFrom: ['peanut', 'almond', 'cashew', 'milk', 'egg', 'sesame', 'gluten', 'wheat'],
  diets: ['vegetarian', 'gluten-free'],
  ...fields,
});

const only = (allergens: string[], diets: string[] = []): DietConstraint => ({
  allergens: allergens.map((code) => ({ code, level: 'allergy', source: 'conversation' })),
  diets: diets.map((code) => ({ code, source: 'conversation' })),
  relaxed: [],
});

describe('dietConstraintOf', () => {
  it('is null when nothing is asked and nothing is saved', () => {
    expect(dietConstraintOf(null, null)).toBeNull();
    expect(dietConstraintOf({ allergens: [], diets: [] }, null)).toBeNull();
  });

  it('applies a saved allergy even when the buyer asks to relax it', () => {
    const constraint = dietConstraintOf(
      { allergens: [{ code: 'peanut', level: 'allergy' }], diets: [] },
      { avoidAllergens: [], diets: [], relax: ['peanut'] },
    );
    expect(constraint).toEqual({
      allergens: [{ code: 'peanut', level: 'allergy', source: 'profile' }],
      diets: [],
      relaxed: [],
    });
  });

  it('relaxes a saved preference or diet only when asked, and shows it as relaxed', () => {
    const profile = {
      allergens: [{ code: 'milk', level: 'preference' as const }],
      diets: ['vegetarian'],
    };
    expect(dietConstraintOf(profile, null)).toEqual({
      allergens: [{ code: 'milk', level: 'preference', source: 'profile' }],
      diets: [{ code: 'vegetarian', source: 'profile' }],
      relaxed: [],
    });
    expect(
      dietConstraintOf(profile, { avoidAllergens: [], diets: [], relax: ['milk', 'vegetarian'] }),
    ).toEqual({ allergens: [], diets: [], relaxed: ['milk', 'vegetarian'] });
  });

  it('treats what the buyer asks now as an allergy, over a relaxed preference', () => {
    const constraint = dietConstraintOf(
      { allergens: [{ code: 'milk', level: 'preference' }], diets: [] },
      { avoidAllergens: ['milk', 'sesame'], diets: ['gluten-free'], relax: ['milk'] },
    );
    expect(constraint).toEqual({
      allergens: [
        { code: 'milk', level: 'allergy', source: 'conversation' },
        { code: 'sesame', level: 'allergy', source: 'conversation' },
      ],
      diets: [{ code: 'gluten-free', source: 'conversation' }],
      relaxed: [],
    });
  });

  it('drops codes outside the fixed lists', () => {
    expect(
      dietConstraintOf(
        { allergens: [{ code: 'bacon', level: 'allergy' }], diets: ['keto'] },
        { avoidAllergens: ['nothing'], diets: ['halal'], relax: [] },
      ),
    ).toBeNull();
  });
});

describe('dietFitOf', () => {
  it('leaves out a product whose facts are missing or not recorded (never "free from")', () => {
    expect(dietFitOf(undefined, only(['peanut']))).toBe('not-recorded');
    expect(dietFitOf({ recorded: false }, only([], ['vegetarian']))).toBe('not-recorded');
  });

  it('leaves out a product that contains or may contain the allergen, even before review', () => {
    expect(dietFitOf(reviewed({ contains: ['peanut'] }), only(['peanut']))).toBe('not-matching');
    expect(dietFitOf(reviewed({ reviewed: false, mayContain: ['sesame'] }), only(['sesame']))).toBe(
      'not-matching',
    );
  });

  it('needs a reviewed, complete statement that lists the allergen as free from', () => {
    expect(dietFitOf(reviewed(), only(['peanut']))).toBeNull();
    expect(dietFitOf(reviewed({ statementComplete: false }), only(['peanut']))).toBe(
      'not-recorded',
    );
    expect(dietFitOf(reviewed({ reviewed: false }), only(['peanut']))).toBe('not-recorded');
    // Lupin is not listed as free from: unknown, so left out.
    expect(dietFitOf(reviewed(), only(['lupin']))).toBe('not-recorded');
  });

  it('checks every member of an allergen group', () => {
    expect(dietFitOf(reviewed({ mayContain: ['walnut'] }), only(['tree-nuts']))).toBe(
      'not-matching',
    );
    // Only some tree nuts are listed as free from.
    expect(dietFitOf(reviewed(), only(['tree-nuts']))).toBe('not-recorded');
  });

  it('keeps every product when every saved preference is set aside', () => {
    const none: DietConstraint = { allergens: [], diets: [], relaxed: ['milk'] };
    expect(dietFitOf(undefined, none)).toBeNull();
    expect(dietFitOf({ recorded: false }, none)).toBeNull();
  });

  it('needs the diet on reviewed facts', () => {
    expect(dietFitOf(reviewed(), only([], ['vegetarian']))).toBeNull();
    expect(dietFitOf(reviewed(), only([], ['low-sugar']))).toBe('not-matching');
    expect(dietFitOf(reviewed({ reviewed: false, diets: [] }), only([], ['vegetarian']))).toBe(
      'not-recorded',
    );
  });
});

describe.each(TEST_MARKET_IDS)('applyDietConstraint in market %s', (marketCode) => {
  const currency = marketCode === 'ZZ' ? 'JPY' : 'AUD';
  const cand = (offer: string, name: string, cents: number): BasketCandidate => ({
    offerId: offer,
    productId: `p-${offer}`,
    sellerId: 'S1',
    sellerName: 'Store',
    name,
    price: money(BigInt(cents), currency),
    priceFrom: false,
    taxInclusive: true,
  });

  it('removes what does not fit before the planner, so it is never picked or offered', () => {
    const peanutBread = cand('o1', 'Bread', 300);
    const plainBread = cand('o2', 'Bread', 400);
    const unknownBread = cand('o3', 'Bread', 200);
    const pasta = cand('o4', 'Pasta', 250);
    const facts = new Map<string, DietFacts>([
      ['o1', reviewed({ contains: ['peanut'] })],
      ['o2', reviewed()],
      ['o3', { recorded: false }],
    ]);
    const applied = applyDietConstraint(
      [[peanutBread, unknownBread, plainBread], [pasta]],
      facts,
      only(['peanut']),
      'guest',
    );
    expect(applied.candidates).toEqual([[plainBread], []]);
    // The same objects pass through (other fields, such as a later stage's, are kept).
    expect(applied.candidates[0]![0]).toBe(plainBread);
    expect(applied.summary).toEqual({
      allergens: [{ code: 'peanut', level: 'allergy', source: 'conversation' }],
      diets: [],
      relaxed: [],
      excludedNotRecorded: 2,
      excludedNotMatching: 1,
      filteredLines: [0, 1],
      profile: 'guest',
      checkLabel: true,
    });
    const proposal = planBasket({
      items: [
        { text: 'bread', quantity: 1, unit: null },
        { text: 'pasta', quantity: 1, unit: null },
      ],
      candidates: applied.candidates,
      mode: 'multi-store',
      goal: 'best-match',
    });
    const offers = JSON.stringify(proposal, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    );
    expect(proposal.stores[0]!.lines.map((line) => line.offerId)).toEqual(['o2']);
    expect(offers).not.toContain('"o1"');
    expect(offers).not.toContain('"o3"');
    expect(proposal.notFound.map((line) => line.text)).toEqual(['pasta']);
  });
});
