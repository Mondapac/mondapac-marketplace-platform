import type { ApiFailure } from '../api/client.ts';
import { FOOD_FIELDS, NUTRIENT_CODES, type FoodChange, type FoodValues } from '@mondapac/ui';
import type { FormField } from './types.ts';

/** What `POST catalog/seller/food-facts/label-read` answers (apps/api FoodLabelReadBody). */
export interface LabelDraft {
  readonly contains: readonly string[];
  readonly mayContain: readonly string[];
  readonly ingredients: string | null;
  readonly basis: string | null;
  readonly nutrition: Readonly<Record<string, number | null>>;
  readonly servingSize: number | null;
}

/** The answer of `GET catalog/seller/food-facts/label-read`. */
export interface LabelReadStatus {
  readonly available: boolean;
  readonly reason: 'off' | 'paused' | null;
}

/** The "Read from label" marks that are still true: nothing the seller changed since. */
export interface LabelMarks {
  readonly allergens: readonly string[];
  readonly fields: readonly string[];
}

export const NO_LABEL_MARKS: LabelMarks = { allergens: [], fields: [] };

/** The nutrient attribute each key of the reading's `nutrition` fills, in label order. */
const NUTRIENT_KEYS: readonly (readonly [string, string])[] = [
  ['energy', NUTRIENT_CODES[0]],
  ['protein', NUTRIENT_CODES[1]],
  ['fatTotal', NUTRIENT_CODES[2]],
  ['fatSaturated', NUTRIENT_CODES[3]],
  ['carbohydrate', NUTRIENT_CODES[4]],
  ['sugars', NUTRIENT_CODES[5]],
  ['sodium', NUTRIENT_CODES[6]],
];

/** What applying a reading will really put on the form (never more than the form offers). */
export interface LabelSummary {
  readonly contains: readonly string[];
  readonly mayContain: readonly string[];
  /** True when the allergen lists are replaced (the label named at least one allergen). */
  readonly allergensReplaced: boolean;
  readonly ingredients: string | null;
  readonly basis: string | null;
  readonly nutritionRows: number;
  readonly servingSize: number | null;
}

export interface LabelApplication {
  readonly changes: readonly FoodChange[];
  readonly marks: LabelMarks;
  readonly summary: LabelSummary;
}

const list = (codes: readonly string[]) => (codes.length === 0 ? undefined : [...codes]);

/**
 * The changes that put a label reading on the form (diet and allergen DA3 part 5b). Only fields
 * this form has are touched. Allergen lists are replaced as a pair, and only when the label named
 * at least one allergen (an empty reading never clears what the seller typed, and never means
 * "None"). Diet ticks and "Allergen statement complete" are never filled: they are the seller's
 * own statement. `null` when the reading holds nothing for this form.
 */
export function labelApplication(
  draft: LabelDraft,
  foodFields: readonly FormField[],
): LabelApplication | null {
  const has = (code: string) => foodFields.some((field) => field.code === code);
  const offered = (code: string) =>
    new Set(foodFields.find((field) => field.code === code)?.options.map((o) => o.code));
  const changes: FoodChange[] = [];
  const fields: string[] = [];
  let allergens: string[] = [];
  let shownContains: string[] = [];
  let shownMay: string[] = [];
  let nutritionRows = 0;
  if (has(FOOD_FIELDS.contains) && has(FOOD_FIELDS.mayContain)) {
    const contains = draft.contains.filter((code) => offered(FOOD_FIELDS.contains).has(code));
    const mayContain = draft.mayContain.filter((code) => offered(FOOD_FIELDS.mayContain).has(code));
    if (contains.length + mayContain.length > 0) {
      changes.push(
        { code: FOOD_FIELDS.contains, value: list(contains) },
        { code: FOOD_FIELDS.mayContain, value: list(mayContain) },
      );
      allergens = [...contains, ...mayContain];
      shownContains = contains;
      shownMay = mayContain;
    }
  }
  if (draft.ingredients !== null && has(FOOD_FIELDS.ingredients)) {
    changes.push({ code: FOOD_FIELDS.ingredients, value: draft.ingredients });
    fields.push(FOOD_FIELDS.ingredients);
  }
  if (draft.basis !== null && has(FOOD_FIELDS.basis)) {
    changes.push({ code: FOOD_FIELDS.basis, value: draft.basis });
    fields.push(FOOD_FIELDS.basis);
    // The panel belongs to its basis: a row the label does not give is cleared with the rest.
    for (const [key, code] of NUTRIENT_KEYS) {
      if (!has(code)) continue;
      const value = draft.nutrition[key] ?? null;
      changes.push({ code, value: value === null ? undefined : String(value) });
      if (value !== null) {
        fields.push(code);
        nutritionRows += 1;
      }
    }
  }
  if (draft.servingSize !== null && has(FOOD_FIELDS.servingSize)) {
    changes.push({ code: FOOD_FIELDS.servingSize, value: String(draft.servingSize) });
    fields.push(FOOD_FIELDS.servingSize);
  }
  if (changes.length === 0) return null;
  const has_ = (code: string) => fields.includes(code);
  return {
    changes,
    marks: { allergens, fields },
    summary: {
      contains: shownContains,
      mayContain: shownMay,
      allergensReplaced: allergens.length > 0,
      ingredients: has_(FOOD_FIELDS.ingredients) ? draft.ingredients : null,
      basis: has_(FOOD_FIELDS.basis) ? draft.basis : null,
      nutritionRows,
      servingSize: has_(FOOD_FIELDS.servingSize) ? draft.servingSize : null,
    },
  };
}

const listOf = (values: FoodValues, code: string): readonly string[] => {
  const value = values[code];
  return Array.isArray(value) ? (value as readonly string[]) : [];
};

/**
 * The marks left after the seller's own change: an attribute they edited, and an allergen whose
 * Contains or May contain state they moved, no longer says "Read from label".
 */
export function marksAfterEdit(
  marks: LabelMarks,
  before: FoodValues,
  changes: readonly FoodChange[],
): LabelMarks {
  if (marks.allergens.length === 0 && marks.fields.length === 0) return marks;
  const touched = new Set(changes.map((change) => change.code));
  const moved = new Set<string>();
  for (const code of [FOOD_FIELDS.contains, FOOD_FIELDS.mayContain]) {
    const change = changes.find((item) => item.code === code);
    if (change === undefined) continue;
    const was = listOf(before, code);
    const now = Array.isArray(change.value) ? (change.value as readonly string[]) : [];
    for (const item of [...was, ...now]) {
      if (was.includes(item) !== now.includes(item)) moved.add(item);
    }
  }
  return {
    allergens: marks.allergens.filter((code) => !moved.has(code)),
    fields: marks.fields.filter((code) => !touched.has(code)),
  };
}

const BY_CODE: Readonly<Record<string, string>> = {
  'food-label.read-off': 'off',
  'food-label.paused': 'paused',
  'food-label.limit-reached': 'limit',
  'request.throttled': 'throttled',
  'food-label.unreadable': 'unreadable',
  'food-label.nothing-read': 'nothing',
  'food-label.failed': 'failed',
  'file.too-large': 'too-large',
  'file.unsupported-type': 'unsupported',
  'file.too-small': 'too-small',
  'file.too-many-pixels': 'unreadable',
  'file.unreadable': 'unreadable',
  'file.busy': 'failed',
  'access.denied': 'denied',
  'access.acting-as-refused': 'denied',
  'request.csrf': 'csrf',
};

/** The message key (under `catalog.edit.food-label.error`) for a refused reading. */
export function labelProblemOf(failure: ApiFailure): string {
  const named = BY_CODE[failure.code];
  if (named !== undefined) return named;
  return failure.status === 0 || failure.status >= 500 ? 'failed' : 'unknown';
}
