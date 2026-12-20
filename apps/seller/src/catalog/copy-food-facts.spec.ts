import { describe, expect, it } from 'vitest';
import { copiedFoodChanges, sourceContentOf } from './copy-food-facts.ts';
import type { FormField, ProductView } from './types.ts';

const field = (code: string, dataType: string): FormField =>
  ({
    code,
    dataType,
    localizable: false,
    required: false,
    isVariantOption: false,
    bounds: {},
    names: {},
    options: [],
  }) as FormField;
const FIELDS = [
  field('food-contains', 'multi-select'),
  field('food-may-contain', 'multi-select'),
  field('food-allergen-statement-complete', 'boolean'),
];
const content = (values: Record<string, unknown>) => ({ attributeValues: values });
const revision = (values: Record<string, unknown>) =>
  ({ content: content(values) }) as unknown as NonNullable<ProductView['published']>;

describe('copy food facts', () => {
  it('reads the newest content: working copy, then the one in review, then the live one', () => {
    const live = revision({ 'food-contains': ['milk'] });
    const pending = revision({ 'food-contains': ['soy'] });
    const working = {
      content: content({ 'food-contains': ['peanut'] }),
      lastSavedAt: '',
      baseRevisionId: null,
    };
    expect(sourceContentOf({ workingCopy: working, pending, published: live })).toBe(
      working.content,
    );
    expect(sourceContentOf({ workingCopy: null, pending, published: live })).toBe(pending.content);
    expect(sourceContentOf({ workingCopy: null, pending: null, published: live })).toBe(
      live.content,
    );
    expect(sourceContentOf({ workingCopy: null, pending: null, published: null })).toBeUndefined();
  });

  it('sets or clears every food field, so nothing of the old facts stays', () => {
    expect(copiedFoodChanges(content({ 'food-contains': ['soy'] }), FIELDS)).toEqual([
      { code: 'food-contains', value: ['soy'] },
      { code: 'food-may-contain', value: undefined },
      { code: 'food-allergen-statement-complete', value: undefined },
    ]);
  });

  it('has nothing to copy from a product without food facts', () => {
    expect(copiedFoodChanges(content({ size: 'L' }), FIELDS)).toBeNull();
    expect(copiedFoodChanges(undefined, FIELDS)).toBeNull();
  });
});
