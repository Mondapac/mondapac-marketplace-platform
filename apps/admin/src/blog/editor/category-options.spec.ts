import { describe, expect, it } from 'vitest';
import { categoryChoices } from './category-options.ts';

describe('post category choices', () => {
  it('puts each subcategory under its top category, named by its path, in position order', () => {
    const choices = categoryChoices(
      [
        { id: 'b', slug: 'news', position: 2, names: { en: 'News' } },
        { id: 'r', slug: 'ramadan', position: 2, parentId: 'a', names: { en: 'Ramadan' } },
        { id: 'a', slug: 'recipes', position: 1, names: { en: 'Recipes', fa: 'دستور پخت' } },
        { id: 'q', slug: 'quick', position: 1, parentId: 'a', names: { en: 'Quick' } },
      ],
      'en-AU',
    );
    expect(choices.map((choice) => choice.label)).toEqual([
      'Recipes',
      'Recipes › Quick',
      'Recipes › Ramadan',
      'News',
    ]);
  });

  it('shows a subcategory whose parent is not listed as a top one, and names in the locale', () => {
    const choices = categoryChoices(
      [{ id: 'r', slug: 'ramadan', parentId: 'gone', names: { en: 'Ramadan', fa: 'رمضان' } }],
      'fa',
    );
    expect(choices).toEqual([{ value: 'r', label: 'رمضان' }]);
  });

  it('offers only active categories, and keeps the post’s own merged or archived one, marked', () => {
    const categories = [
      { id: 'a', slug: 'recipes', position: 1, state: 'active', names: { en: 'Recipes' } },
      { id: 'm', slug: 'meals', position: 2, state: 'merged', names: { en: 'Meals' } },
      { id: 'x', slug: 'old', position: 3, state: 'archived', names: { en: 'Old' } },
      { id: 'q', slug: 'quick', parentId: 'a', state: 'archived', names: { en: 'Quick' } },
    ] as const;
    expect(categoryChoices(categories, 'en').map((choice) => choice.value)).toEqual(['a']);
    const mark = (label: string, state: string) => `${label} (${state})`;
    expect(categoryChoices(categories, 'en', 'q', mark)).toEqual([
      { value: 'a', label: 'Recipes' },
      { value: 'q', label: 'Recipes › Quick (archived)' },
    ]);
    expect(categoryChoices(categories, 'en', 'm', mark)).toEqual([
      { value: 'a', label: 'Recipes' },
      { value: 'm', label: 'Meals (merged)' },
    ]);
  });

  it('keeps today’s flat list as it is (no parent given)', () => {
    const choices = categoryChoices([{ id: 'a', slug: 'a', names: { en: 'A' } }], 'en');
    expect(choices).toEqual([{ value: 'a', label: 'A' }]);
  });
});
