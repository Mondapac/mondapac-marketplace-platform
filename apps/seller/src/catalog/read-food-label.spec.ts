import { describe, expect, it } from 'vitest';
import {
  labelApplication,
  labelProblemOf,
  marksAfterEdit,
  type LabelDraft,
} from './read-food-label.ts';
import type { FormField } from './types.ts';

const field = (code: string, options: string[] = []): FormField => ({
  code,
  dataType: 'text',
  localizable: false,
  required: false,
  isVariantOption: false,
  bounds: {},
  names: {},
  options: options.map((option) => ({ code: option, labels: {} })),
});
const FIELDS = [
  field('food-contains', ['milk', 'egg', 'soy']),
  field('food-may-contain', ['milk', 'egg', 'soy']),
  field('food-allergen-statement-complete'),
  field('food-diet', ['vegan']),
  field('food-ingredients'),
  field('food-nutrition-basis'),
  field('food-energy'),
  field('food-sugars'),
  field('food-serving-size'),
];
const EMPTY: LabelDraft = {
  contains: [],
  mayContain: [],
  ingredients: null,
  basis: null,
  nutrition: {},
  servingSize: null,
};

describe('label application', () => {
  it('fills allergens, ingredients, panel and serving, never the diet or the statement', () => {
    const result = labelApplication(
      {
        contains: ['milk', 'unknown'],
        mayContain: ['soy'],
        ingredients: 'Milk, sugar',
        basis: 'per-100g',
        nutrition: { energy: 1500, sugars: 12.5, protein: 3 },
        servingSize: 30,
      },
      FIELDS,
    )!;
    const byCode = Object.fromEntries(result.changes.map((c) => [c.code, c.value]));
    expect(byCode['food-contains']).toEqual(['milk']);
    expect(byCode['food-may-contain']).toEqual(['soy']);
    expect(byCode['food-ingredients']).toBe('Milk, sugar');
    expect(byCode['food-nutrition-basis']).toBe('per-100g');
    expect(byCode['food-energy']).toBe('1500');
    expect(byCode['food-sugars']).toBe('12.5');
    expect(byCode['food-serving-size']).toBe('30');
    expect(byCode).not.toHaveProperty('food-diet');
    expect(byCode).not.toHaveProperty('food-allergen-statement-complete');
    expect([...result.marks.allergens].sort()).toEqual(['milk', 'soy']);
    expect(result.marks.fields).toContain('food-energy');
  });

  it('keeps the seller’s allergens when the label named none, and says nothing to apply', () => {
    expect(labelApplication(EMPTY, FIELDS)).toBeNull();
    const only = labelApplication({ ...EMPTY, ingredients: 'Salt' }, FIELDS)!;
    expect(only.changes.map((c) => c.code)).toEqual(['food-ingredients']);
  });

  it('clears a panel row the label does not give, with its basis', () => {
    const result = labelApplication(
      { ...EMPTY, basis: 'per-100g', nutrition: { energy: 1000, sugars: null } },
      FIELDS,
    )!;
    expect(result.changes.find((c) => c.code === 'food-sugars')).toEqual({
      code: 'food-sugars',
      value: undefined,
    });
    expect(result.marks.fields).not.toContain('food-sugars');
  });

  it('skips fields the form does not have', () => {
    const result = labelApplication({ ...EMPTY, ingredients: 'Salt', servingSize: 5 }, [
      field('food-ingredients'),
    ])!;
    expect(result.changes.map((c) => c.code)).toEqual(['food-ingredients']);
  });
});

describe('marks after an edit', () => {
  const marks = { allergens: ['milk', 'soy'], fields: ['food-ingredients', 'food-energy'] };
  it('drops the mark of an attribute the seller typed in', () => {
    const next = marksAfterEdit(marks, {}, [{ code: 'food-ingredients', value: 'x' }]);
    expect(next.fields).toEqual(['food-energy']);
    expect(next.allergens).toEqual(['milk', 'soy']);
  });
  it('drops the mark of an allergen the seller moved, keeps the others', () => {
    const before = { 'food-contains': ['milk'], 'food-may-contain': ['soy'] };
    const next = marksAfterEdit(marks, before, [
      { code: 'food-contains', value: undefined },
      { code: 'food-may-contain', value: ['soy'] },
    ]);
    expect(next.allergens).toEqual(['soy']);
  });
});

describe('label problems', () => {
  it('names the refusals', () => {
    expect(labelProblemOf({ status: 429, code: 'food-label.limit-reached' })).toBe('limit');
    expect(labelProblemOf({ status: 422, code: 'food-label.nothing-read' })).toBe('nothing');
    expect(labelProblemOf({ status: 0, code: 'network' })).toBe('failed');
    expect(labelProblemOf({ status: 418, code: 'x' })).toBe('unknown');
  });
});
