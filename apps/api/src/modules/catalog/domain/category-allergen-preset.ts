import { err, ok } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';

/**
 * Allergen presets of categories (diet and allergen plan section 8b, DA3 part 5b): "dairy: milk
 * Contains". A preset is a starting point offered to the seller of a product in the category, never
 * a fact: the seller applies it by choice, checks it against the pack label, and no preset ever
 * fills "None", a diet, or "Allergen statement complete". A product's category and its ancestors
 * are looked at in order; the nearest category with a preset gives it whole (a subcategory
 * replaces its parent's preset, never adds to it). This file is the pure part.
 */

/** The most allergens one preset may name (the Market lists fewer; this bounds a request). */
export const PRESET_MAX_ALLERGENS = 30;

/** The two marks a preset may give an allergen; "none" is never a preset. */
export const PRESET_MARKS = ['contains', 'may-contain'] as const;
export type PresetMark = (typeof PRESET_MARKS)[number];

export const isPresetMark = (value: unknown): value is PresetMark =>
  value === 'contains' || value === 'may-contain';

/** One preset: allergen codes of the Market's list, each in one list only. */
export interface AllergenPreset {
  readonly contains: readonly string[];
  readonly mayContain: readonly string[];
}

export const EMPTY_PRESET: AllergenPreset = { contains: [], mayContain: [] };

export const isEmptyPreset = (preset: AllergenPreset): boolean =>
  preset.contains.length === 0 && preset.mayContain.length === 0;

/** One stored row: a category's allergen and its mark. */
export interface AllergenPresetRow {
  readonly categoryId: Id<'Category'>;
  readonly allergenCode: string;
  readonly mark: PresetMark;
}

/** A preset as a category sees it: where it came from. */
export interface EffectiveAllergenPreset extends AllergenPreset {
  /** The category that carries the preset (the product's own category or an ancestor). */
  readonly categoryId: Id<'Category'>;
}

export type AllergenPresetRefusal = {
  readonly code: 'validation.failed';
  readonly fields: readonly { path: string; code: string }[];
};

/**
 * A request's lists as a preset: two arrays of allergen codes the Market offers, no code twice
 * and none in both lists. Codes are kept in the Market's order.
 */
export function presetOf(
  contains: unknown,
  mayContain: unknown,
  offered: readonly string[],
): Result<AllergenPreset, AllergenPresetRefusal> {
  const fields: { path: string; code: string }[] = [];
  const list = (raw: unknown, path: string): readonly string[] => {
    if (!Array.isArray(raw) || raw.length > PRESET_MAX_ALLERGENS) {
      fields.push({ path, code: 'type' });
      return [];
    }
    const seen = new Set<string>();
    for (const item of raw as unknown[]) {
      if (typeof item !== 'string' || !offered.includes(item)) {
        fields.push({ path, code: 'value' });
        return [];
      }
      if (seen.has(item)) {
        fields.push({ path, code: 'duplicate' });
        return [];
      }
      seen.add(item);
    }
    return offered.filter((code) => seen.has(code));
  };
  const first = list(contains, 'contains');
  const second = list(mayContain, 'mayContain');
  if (first.some((code) => second.includes(code))) {
    fields.push({ path: 'mayContain', code: 'also-contains' });
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  return ok({ contains: first, mayContain: second });
}

/** The preset a category itself holds, from its rows. */
export function presetOfRows(rows: readonly AllergenPresetRow[]): AllergenPreset {
  return {
    contains: rows.filter((row) => row.mark === 'contains').map((row) => row.allergenCode),
    mayContain: rows.filter((row) => row.mark === 'may-contain').map((row) => row.allergenCode),
  };
}

/**
 * The preset a product in the category at the head of `chain` starts from: `chain` lists the
 * category first, then its parent, up to the root; the first category holding any row gives its
 * preset. Codes the Market no longer offers are left out. Null when no category has one.
 */
export function effectivePreset(
  chain: readonly Id<'Category'>[],
  rows: readonly AllergenPresetRow[],
  offered: readonly string[],
): EffectiveAllergenPreset | null {
  for (const categoryId of chain) {
    const own = rows.filter((row) => row.categoryId === categoryId);
    if (own.length === 0) continue;
    const preset = presetOfRows(own);
    const inOrder = (codes: readonly string[]) => offered.filter((code) => codes.includes(code));
    const shown = { contains: inOrder(preset.contains), mayContain: inOrder(preset.mayContain) };
    // A category whose every allergen left the Market's list holds nothing to offer; look higher.
    if (isEmptyPreset(shown)) continue;
    return { categoryId, ...shown };
  }
  return null;
}
