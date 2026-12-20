import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import type { NutrientKey, NutritionBasis } from './food-facts';
import {
  ingredientsOf,
  LABEL_NUTRIENT_MAX,
  LABEL_SERVING_SIZE_MAX,
  numberOf,
  type LabelReadDraft,
} from './food-label-read';

/**
 * The barcode lookup of the Food facts card (diet and allergen plan 8b; DA2 part 5): the GTIN of a
 * pack is looked up in an open product database (Open Food Facts, data under the Open Database
 * Licence) and its record becomes a draft of the card for the seller to check, like a label
 * photo's. The lookup stays off until the licence is cleared (`food-entry-barcode` cannot be
 * switched on before then). Nothing is stored: the seller saves the form through the usual checks.
 *
 * The record is outside data: only the fields named here are read, allergen tags are mapped to the
 * platform's codes by a fixed table (a group tag such as "nuts" names no single tree nut, so it is
 * left out and counted), numbers are bounded like the attributes, text is plain and cut.
 */

/** The GTIN lengths of retail packs: GTIN-8, UPC-A (12), EAN-13 and GTIN-14. */
const GTIN = /^(?:\d{8}|\d{12}|\d{13}|\d{14})$/;

/** Whether `value` is a GTIN with a correct check digit (GS1 mod 10). */
export function isGtin(value: string): boolean {
  if (!GTIN.test(value)) return false;
  const digits = Array.from(value, Number);
  const check = digits.pop()!;
  const sum = digits
    .reverse()
    .reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** Open Food Facts allergen tags and the platform code each names (none for a group tag). */
export const BARCODE_ALLERGEN_TAGS: Readonly<Record<string, string>> = Object.freeze({
  'en:peanuts': 'peanut',
  'en:milk': 'milk',
  'en:eggs': 'egg',
  'en:sesame-seeds': 'sesame',
  'en:soybeans': 'soy',
  'en:fish': 'fish',
  'en:crustaceans': 'crustacean',
  'en:molluscs': 'mollusc',
  'en:lupin': 'lupin',
  'en:gluten': 'gluten',
  'en:wheat': 'wheat',
  'en:sulphur-dioxide-and-sulphites': 'sulphites',
  'en:celery': 'celery',
  'en:mustard': 'mustard',
  'en:almonds': 'almond',
  'en:brazil-nuts': 'brazil-nut',
  'en:cashew-nuts': 'cashew',
  'en:hazelnuts': 'hazelnut',
  'en:macadamia-nuts': 'macadamia',
  'en:pecan-nuts': 'pecan',
  'en:pine-nuts': 'pine-nut',
  'en:pistachio-nuts': 'pistachio',
  'en:walnuts': 'walnut',
});

/** The nutriment keys of a record per 100 g or 100 mL; sodium is in grams there. */
const NUTRIMENT_KEYS: Readonly<Record<NutrientKey, string>> = Object.freeze({
  energy: 'energy-kj_100g',
  protein: 'proteins_100g',
  fatTotal: 'fat_100g',
  fatSaturated: 'saturated-fat_100g',
  carbohydrate: 'carbohydrates_100g',
  sugars: 'sugars_100g',
  sodium: 'sodium_100g',
});

/** Where a barcode draft came from: shown with the draft, as the database's licence asks. */
export interface BarcodeSourceAttribution {
  readonly name: 'Open Food Facts';
  readonly licence: 'ODbL-1.0';
  /** The record's public page, built by code from the checked GTIN (never from the record). */
  readonly url: string;
}

/** The attribution of the record of `gtin` (a checked GTIN: digits only). */
export function barcodeSourceOf(gtin: string): BarcodeSourceAttribution {
  if (!isGtin(gtin)) throw new Error('barcodeSourceOf: not a GTIN');
  return Object.freeze({
    name: 'Open Food Facts',
    licence: 'ODbL-1.0',
    url: `https://world.openfoodfacts.org/product/${gtin}`,
  });
}

/** The draft of one barcode, with what could not be mapped. */
export interface BarcodeDraft extends LabelReadDraft {
  /** Allergen tags of the record that name no single allergen of the Market (e.g. "nuts"). */
  readonly unmatchedAllergens: number;
}

export type BarcodeRecordFailure =
  /** The database has no record of the GTIN, or one without any food fact. */
  'food-barcode.not-found';

const recordOf = (raw: unknown): Record<string, unknown> | null =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;

function tagsOf(raw: unknown): string[] {
  return Array.isArray(raw)
    ? raw.filter((tag): tag is string => typeof tag === 'string').slice(0, 100)
    : [];
}

/**
 * The draft in a product record (`product` of the API's answer). `allowed` is the Market's
 * allergen codes in its order. An allergen in both lists stays in `contains` only.
 */
export function barcodeDraftOf(
  product: unknown,
  allowed: readonly string[],
): Result<BarcodeDraft, BarcodeRecordFailure> {
  const record = recordOf(product);
  if (record === null) return err('food-barcode.not-found');
  let unmatched = 0;
  const codes = (raw: unknown): string[] => {
    const named = new Set<string>();
    for (const tag of tagsOf(raw)) {
      const code = Object.hasOwn(BARCODE_ALLERGEN_TAGS, tag)
        ? BARCODE_ALLERGEN_TAGS[tag]
        : undefined;
      if (code !== undefined && allowed.includes(code)) named.add(code);
      else unmatched += 1;
    }
    return allowed.filter((code) => named.has(code));
  };
  const contains = codes(record.allergens_tags);
  const mayContain = codes(record.traces_tags).filter((code) => !contains.includes(code));

  const nutriments = recordOf(record.nutriments) ?? {};
  const hasPer100 = Object.values(NUTRIMENT_KEYS).some((key) => nutriments[key] !== undefined);
  const basis: NutritionBasis | null = !hasPer100
    ? null
    : record.product_quantity_unit === 'ml'
      ? 'per-100ml'
      : 'per-100g';
  const nutrition = Object.fromEntries(
    (Object.keys(NUTRIMENT_KEYS) as NutrientKey[]).map((key) => {
      if (basis === null) return [key, null];
      const raw = nutriments[NUTRIMENT_KEYS[key]];
      if (key !== 'sodium') return [key, numberOf(raw, LABEL_NUTRIENT_MAX[key])];
      // Sodium is in grams in the record and in milligrams in the attribute.
      const grams = typeof raw === 'number' ? raw : numberOf(raw, LABEL_NUTRIENT_MAX.sodium / 1000);
      return [key, grams === null ? null : numberOf(grams * 1000, LABEL_NUTRIENT_MAX.sodium)];
    }),
  ) as Record<NutrientKey, number | null>;
  const servingSize =
    basis === null ? null : numberOf(record.serving_quantity, LABEL_SERVING_SIZE_MAX);
  const ingredients = ingredientsOf(record.ingredients_text_en ?? record.ingredients_text);

  const nothing =
    contains.length === 0 &&
    mayContain.length === 0 &&
    ingredients === null &&
    Object.values(nutrition).every((value) => value === null);
  if (nothing) return err('food-barcode.not-found');
  return ok({
    contains,
    mayContain,
    ingredients,
    basis,
    nutrition,
    servingSize,
    unmatchedAllergens: unmatched,
  });
}
