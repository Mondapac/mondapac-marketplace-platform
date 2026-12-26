'use client';

import { Banner, Button, FOOD_FIELDS, type FoodChange } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { pickLabel } from './draft-content.ts';
import type { FormField } from './types.ts';

/** What `GET catalog/seller/food-facts/category-presets` answers for one asked category. */
export interface CategoryPreset {
  readonly categoryId: string;
  readonly sourceCategoryId: string;
  readonly contains: readonly string[];
  readonly mayContain: readonly string[];
}

const isList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

const isPreset = (item: unknown): item is CategoryPreset => {
  const preset = item as CategoryPreset;
  return (
    typeof item === 'object' &&
    item !== null &&
    typeof preset.categoryId === 'string' &&
    isList(preset.contains) &&
    isList(preset.mayContain)
  );
};

/** The preset of one category, cut down to the allergens this form offers (never more). */
export function presetFor(
  preset: CategoryPreset,
  foodFields: readonly FormField[],
): { contains: string[]; mayContain: string[] } | null {
  const offered = (code: string) =>
    new Set(foodFields.find((field) => field.code === code)?.options.map((o) => o.code));
  const contains = preset.contains.filter((code) => offered(FOOD_FIELDS.contains).has(code));
  const mayContain = preset.mayContain.filter((code) => offered(FOOD_FIELDS.mayContain).has(code));
  return contains.length + mayContain.length === 0 ? null : { contains, mayContain };
}

/**
 * "Category starting point" on the Food facts card (diet and allergen DA3 part 5b): the allergens
 * the platform's admins set on the product's category, offered to be put on the form. It changes
 * only the two allergen lists, only when the seller presses the button, and never the diet ticks
 * or "Allergen statement complete": a preset is a starting point to check against the pack, never
 * a statement that the product is free of anything. Hidden when no category has a preset, or when
 * the read fails.
 */
export function CategoryPresetLine({
  categoryIds,
  nameOf,
  foodFields,
  current,
  onApply,
}: {
  readonly categoryIds: readonly string[];
  readonly nameOf: (categoryId: string) => string;
  readonly foodFields: readonly FormField[];
  /** The allergens now on the form. */
  readonly current: {
    readonly contains: readonly string[];
    readonly mayContain: readonly string[];
  };
  readonly onApply: (changes: readonly FoodChange[]) => void;
}) {
  const t = useTranslations('catalog.edit.food-preset');
  const locale = useLocale();
  const [presets, setPresets] = useState<readonly CategoryPreset[]>([]);
  const [applied, setApplied] = useState<string | null>(null);
  const key = categoryIds.join(',');

  useEffect(() => {
    let live = true;
    if (key === '') {
      setPresets([]);
      return;
    }
    void callApi<{ presets: unknown }>(
      'GET',
      `catalog/seller/food-facts/category-presets?categoryIds=${key}`,
    ).then((result) => {
      if (!live) return;
      const list = result?.ok === true ? result.body?.presets : null;
      setPresets(Array.isArray(list) ? list.filter(isPreset) : []);
    });
    return () => {
      live = false;
    };
  }, [key]);

  const rows = presets
    .map((preset) => ({ preset, shown: presetFor(preset, foodFields) }))
    .filter((row) => row.shown !== null);
  if (rows.length === 0) return null;
  const hasCurrent = current.contains.length + current.mayContain.length > 0;
  const nameOfCode = (code: string) =>
    pickLabel(
      foodFields.flatMap((field) => field.options).find((option) => option.code === code)?.labels ??
        {},
      locale,
      code,
    );
  const words = (codes: readonly string[]) => codes.map(nameOfCode).join(', ');
  // An empty list is left out, never written as "none": a preset says what to start from only.
  const lineOf = (name: string, shown: { contains: string[]; mayContain: string[] }) =>
    [
      shown.contains.length === 0 ? null : t('line-contains', { contains: words(shown.contains) }),
      shown.mayContain.length === 0
        ? null
        : t('line-may-contain', { mayContain: words(shown.mayContain) }),
    ]
      .filter((part) => part !== null)
      .join(' ')
      .replace(/^/, `${name}: `);

  return (
    <div className="flex flex-col gap-2" aria-label={t('title')} role="group">
      <p className="m-0 text-sm font-medium">{t('title')}</p>
      <p className="m-0 text-sm text-fg-muted">{t('help')}</p>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {rows.map(({ preset, shown }) => (
          <li key={preset.categoryId} className="flex flex-wrap items-center gap-2 text-sm">
            <span>{lineOf(nameOf(preset.categoryId), shown!)}</span>
            <Button
              variant="secondary"
              onClick={() => {
                onApply([
                  {
                    code: FOOD_FIELDS.contains,
                    value: shown!.contains.length === 0 ? undefined : [...shown!.contains],
                  },
                  {
                    code: FOOD_FIELDS.mayContain,
                    value: shown!.mayContain.length === 0 ? undefined : [...shown!.mayContain],
                  },
                ]);
                setApplied(JSON.stringify([shown!.contains, shown!.mayContain]));
              }}
            >
              {hasCurrent ? t('replace') : t('apply')}
            </Button>
          </li>
        ))}
      </ul>
      {hasCurrent ? <p className="m-0 text-sm text-attention-fg">{t('replaces')}</p> : null}
      {applied === JSON.stringify([current.contains, current.mayContain]) ? (
        <Banner tone="attention">{t('applied')}</Banner>
      ) : null}
    </div>
  );
}
