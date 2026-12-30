import { describe, expect, it } from 'vitest';
import { liveFilterGroupsOf } from '../storefront/listing-source.ts';
import { foodVocabularyOf } from './food-vocabulary.ts';

const answer = (name: string) => ({
  allergens: [{ code: 'gluten', name }],
  diets: [],
  groups: [],
  computedDiets: [],
});

describe('foodVocabularyOf', () => {
  it('keeps the default-locale name at the end of a long translated name', () => {
    const name = `${'ग्लूटेन '.repeat(14).trim()} / Gluten (barley, rye, oats)`;
    expect(name.length).toBeGreaterThan(80);
    expect(foodVocabularyOf(answer(name))?.allergens).toEqual([{ code: 'gluten', name }]);
  });

  it('keeps it in the "Free from" filter of the search page too', () => {
    const label = `${'x'.repeat(120)} / ${'y'.repeat(120)}`;
    const groups = liveFilterGroupsOf([
      {
        code: 'food-free-from',
        name: 'Free from',
        kind: 'choice',
        options: [{ code: 'a', label }],
      },
    ]);
    expect(groups[0]?.options[0]?.label).toBe(label);
  });
});
