import { describe, expect, it } from 'vitest';
import {
  categoryTaxDefault,
  followCategoryTax,
  taxChoiceOf,
  taxReasonFits,
  tidyTaxReason,
} from './tax-choice.ts';

// The tax category of a product form against its main category (ADR-0073 decision 8). The codes come
// from the Market, so a Market with two and one with three tax categories are exercised.

const REASON = 'Sold as a treat.';

describe('a typed reason', () => {
  it('is tidied and freed of characters nobody sees, but keeps the joiners', () => {
    expect(tidyTaxReason('  Sold \n as\u202e a treat. ')).toBe(REASON);
    expect(tidyTaxReason('می\u200cشود')).toBe('می\u200cشود');
  });
  it('fits between 10 and 500 characters', () => {
    expect(taxReasonFits('too short')).toBe(false);
    expect(taxReasonFits('ten chars.')).toBe(true);
    expect(taxReasonFits('x'.repeat(501))).toBe(false);
  });
});

describe('categoryTaxDefault', () => {
  it('is null for no category, one that must be chosen, and the answer of an older API', () => {
    const categories = [
      { categoryId: 'a', taxCategoryCode: 'zero' },
      { categoryId: 'b', taxCategoryCode: null },
      { categoryId: 'c' },
    ];
    expect(
      ['a', 'b', 'c', 'x', null, undefined].map((id) => categoryTaxDefault(categories, id)),
    ).toEqual(['zero', null, null, null, null, null]);
  });
});

describe.each([
  ['AU', ['taxable', 'gst_free', 'taxable']],
  ['ZZ', ['standard', 'zero', 'reduced']],
] as const)('the tax choice in market %s', (_market, [a, b, c]) => {
  it('follows a new category while nobody chose a value', () => {
    const follow = (value: string, before: string | null, after: string | null) =>
      followCategoryTax({ value, before, after, everPublished: false });
    expect(follow('', null, a)).toBe(a);
    expect(follow(a, a, b)).toBe(b);
    expect(follow(a, a, null)).toBe('');
    expect(follow(b, a, c)).toBe(b);
    expect(follow(b, null, a)).toBe(b);
  });
  it('never changes a product that was published', () => {
    for (const value of ['', a]) {
      expect(followCategoryTax({ value, before: a, after: b, everPublished: true })).toBe(value);
    }
  });

  const current = { taxCategoryCode: b, mainCategoryId: 'main' };
  it('needs a reason only when the value differs from what the category gives', () => {
    const choice = (categoryDefault: string | null, reason = '', taxCategoryCode: string = b) =>
      taxChoiceOf({
        current: { ...current, taxCategoryCode },
        published: null,
        categoryDefault,
        reason,
      });
    const free = { differs: false, reasonRequired: false, reasonReady: true };
    expect(choice(b)).toEqual(free);
    expect(choice(null)).toEqual(free);
    expect(choice(a, '', '')).toEqual(free);
    expect(choice(a)).toEqual({ differs: true, reasonRequired: true, reasonReady: false });
    expect(choice(a, 'short').reasonReady).toBe(false);
    expect(choice(a, REASON).reasonReady).toBe(true);
  });
  it('does not count characters nobody sees to the shortest length', () => {
    expect(taxReasonFits('\u3164'.repeat(12))).toBe(false);
    expect(taxReasonFits('\u3164 '.repeat(12))).toBe(false);
    expect(taxReasonFits(`short${'\u2800'.repeat(12)}`)).toBe(false);
    expect(taxReasonFits('می\u200cشود خورد')).toBe(true);
  });
  it('does not ask a published product again until its tax or main category changes', () => {
    const choice = (published: { taxCategoryCode: string; mainCategoryId: string }, reason = '') =>
      taxChoiceOf({ current, published, categoryDefault: a, reason });
    expect(choice(current)).toEqual({ differs: true, reasonRequired: false, reasonReady: true });
    expect(choice(current, 'short').reasonReady).toBe(false);
    expect(choice({ ...current, mainCategoryId: 'other' }).reasonRequired).toBe(true);
    expect(choice({ ...current, taxCategoryCode: a }).reasonRequired).toBe(true);
  });
});
