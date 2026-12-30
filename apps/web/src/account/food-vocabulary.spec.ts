import { describe, expect, it } from 'vitest';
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
});
