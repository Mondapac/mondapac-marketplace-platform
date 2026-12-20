import { SAMPLE_FOOD_VOCABULARY } from '../account/food-vocabulary.ts';

// The diet and allergen facts the product page and the cart show (diet and allergen plan section 9,
// DA4): what `GET catalog/food-facts?offerIds=` answers, checked here, and the sample the preview
// store shows. Pure, so the server reads, the client parts and the tests share it.

/** One Offer's facts as the API answers them (`CatalogFacade.dietFacts`). */
export type OfferFood =
  | { readonly recorded: false }
  | {
      readonly recorded: true;
      /** False: the facts wait for review; only the restrictive ones show. */
      readonly reviewed: boolean;
      /** Allergen codes, always shown. */
      readonly contains: readonly string[];
      /** Allergen codes (the product's own plus the seller's kitchen), always shown. */
      readonly mayContain: readonly string[];
      /** The seller says the lists are complete; false until reviewed. */
      readonly statementComplete: boolean;
      /** The Market's allergens neither contained nor maybe contained; empty unless complete. */
      readonly freeFrom: readonly string[];
      /** Declared and computed diet codes; empty until reviewed. */
      readonly diets: readonly string[];
    };

/** The nutrition rows of the label, per 100 g or 100 mL (energy kJ, sodium mg, the rest g). */
export const NUTRIENTS = [
  'energy',
  'protein',
  'fatTotal',
  'fatSaturated',
  'carbohydrate',
  'sugars',
  'sodium',
] as const;
export type Nutrient = (typeof NUTRIENTS)[number];

export interface FoodPanel {
  readonly basis: 'per-100g' | 'per-100ml' | null;
  /** g or mL as the basis; null when the label gives none. */
  readonly servingSize: number | null;
  readonly nutrition: Readonly<Partial<Record<Nutrient, number>>>;
  /** As printed on the pack. */
  readonly ingredients: string | null;
}

/** The food data of one product page: each Offer's facts (by Offer id) and the product's panel. */
export interface ProductFood {
  readonly offers: Readonly<Record<string, OfferFood>>;
  readonly panel: FoodPanel | null;
  /**
   * The Offer ids (lower case) the read asked about. An Offer outside it was never asked (over the
   * read's limit): its facts are unknown, never "not recorded".
   */
  readonly asked: readonly string[];
}

/**
 * What the page shows. `hidden`: the Market's switch is off (nothing about food is drawn).
 * `unavailable`: the switch is on but the facts could not be read (fail closed: the page says so
 * and asks the buyer to read the label, never shows "not recorded").
 */
export type ProductFoodRead =
  | { readonly kind: 'hidden' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'shown'; readonly food: ProductFood };

const CODE = /^[a-z][a-z0-9-]{0,39}$/;
const MAX_CODES = 40;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function codesOf(value: unknown): readonly string[] | null {
  if (!Array.isArray(value) || value.length > MAX_CODES) return null;
  if (!value.every((code) => typeof code === 'string' && CODE.test(code))) return null;
  return [...new Set(value as string[])];
}

/** One Offer's facts, or null when any part is not what it should be. */
export function offerFoodOf(value: unknown): OfferFood | null {
  if (!isRecord(value)) return null;
  if (value.recorded === false) return { recorded: false };
  if (value.recorded !== true || typeof value.reviewed !== 'boolean') return null;
  if (typeof value.statementComplete !== 'boolean') return null;
  const contains = codesOf(value.contains);
  const mayContain = codesOf(value.mayContain);
  const freeFrom = codesOf(value.freeFrom);
  const diets = codesOf(value.diets);
  if (contains === null || mayContain === null || freeFrom === null || diets === null) return null;
  // Permissive facts are shown only once reviewed, whatever the answer holds.
  const reviewed = value.reviewed;
  return {
    recorded: true,
    reviewed,
    contains,
    mayContain: mayContain.filter((code) => !contains.includes(code)),
    statementComplete: reviewed && value.statementComplete,
    freeFrom: reviewed && value.statementComplete ? freeFrom : [],
    diets: reviewed ? diets : [],
  };
}

const MAX_NUMBER = 100_000;

function panelOf(value: unknown): FoodPanel | null {
  if (!isRecord(value)) return null;
  const basis = value.basis === 'per-100g' || value.basis === 'per-100ml' ? value.basis : null;
  if (value.basis !== null && basis === null) return null;
  const nutrition: Partial<Record<Nutrient, number>> = {};
  if (!isRecord(value.nutrition)) return null;
  for (const key of NUTRIENTS) {
    const number = value.nutrition[key];
    if (number === undefined) continue;
    if (typeof number !== 'number' || !Number.isFinite(number)) return null;
    if (number < 0 || number > MAX_NUMBER) return null;
    nutrition[key] = number;
  }
  const serving = value.servingSize;
  const servingSize =
    typeof serving === 'number' && Number.isFinite(serving) && serving > 0 && serving <= MAX_NUMBER
      ? serving
      : null;
  if (serving !== null && servingSize === null) return null;
  const ingredients =
    typeof value.ingredients === 'string'
      ? Array.from(value.ingredients.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim())
          .slice(0, 2000)
          .join('') || null
      : null;
  if (value.ingredients !== null && typeof value.ingredients !== 'string') return null;
  // Rows need a basis: without one the column cannot be told.
  return basis === null
    ? { basis: null, servingSize: null, nutrition: {}, ingredients }
    : { basis, servingSize, nutrition, ingredients };
}

/**
 * The answer of `GET catalog/food-facts` for one product: `hidden` while the switch is off,
 * `unavailable` when the answer is malformed (fail closed), else the facts of the asked Offers
 * (keyed in lower case) and the product's panel (the first one the API gives for `productId`).
 */
export function productFoodOf(
  body: unknown,
  productId: string,
  asked: readonly string[],
): ProductFoodRead {
  if (!isRecord(body)) return { kind: 'unavailable' };
  if (body.shown === false) return { kind: 'hidden' };
  if (body.shown !== true || !Array.isArray(body.offers) || !Array.isArray(body.products)) {
    return { kind: 'unavailable' };
  }
  const offers: Record<string, OfferFood> = {};
  for (const entry of body.offers) {
    if (!isRecord(entry) || typeof entry.offerId !== 'string') return { kind: 'unavailable' };
    const facts = offerFoodOf(entry.facts);
    const key = entry.offerId.toLowerCase();
    // A repeated Offer is not a well-formed answer.
    if (facts === null || key in offers) return { kind: 'unavailable' };
    offers[key] = facts;
  }
  let panel: FoodPanel | null = null;
  for (const entry of body.products) {
    if (!isRecord(entry) || typeof entry.productId !== 'string') return { kind: 'unavailable' };
    if (entry.productId.toLowerCase() !== productId.toLowerCase()) continue;
    panel = panelOf(entry.panel);
    if (panel === null) return { kind: 'unavailable' };
    break;
  }
  return {
    kind: 'shown',
    food: { offers, panel, asked: asked.map((id) => id.toLowerCase()) },
  };
}

/**
 * The facts of an Offer: an Offer asked and left out of the answer is "not recorded" (not
 * published, or no facts); one never asked is null (unknown: the page says so, fail closed).
 */
export function foodOfOffer(food: ProductFood, offerId: string): OfferFood | null {
  const key = offerId.toLowerCase();
  if (!food.asked.includes(key)) return null;
  return food.offers[key] ?? { recorded: false };
}

/** The four tiles of the page, in order: energy, protein, fat, sodium (the mock, v33). */
export const KEY_NUTRIENTS: readonly Nutrient[] = ['energy', 'protein', 'fatTotal', 'sodium'];

/** kJ to Calories (kcal), as Australian labels round it. */
export const caloriesOf = (kilojoules: number): number => Math.round(kilojoules / 4.184);

/** A row per serving: the per-100 value times the serving size, or null without one. */
export function perServing(value: number, servingSize: number | null): number | null {
  if (servingSize === null) return null;
  return (value * servingSize) / 100;
}

/** The sample product the preview store shows food data on (whole chicken, as in the mock). */
const SAMPLE_PRODUCT = 'whole-chicken';

/** The preview store's food data: only for the sample chicken, like the design mock. */
const mayContainOf = (offerId: string): string[] =>
  offerId.endsWith(':logan-road') ? ['sesame'] : [];

export function sampleProductFood(productId: string, offerIds: readonly string[]): ProductFoodRead {
  // The other sample products are not food data samples: no section.
  if (productId !== SAMPLE_PRODUCT) return { kind: 'hidden' };
  const offers: Record<string, OfferFood> = {};
  for (const id of offerIds) {
    offers[id.toLowerCase()] = {
      recorded: true,
      reviewed: true,
      contains: [],
      // The last seller's kitchen handles sesame (the shop-level "may contain").
      mayContain: mayContainOf(id),
      statementComplete: true,
      // As the API answers it: the Market's allergens neither contained nor maybe contained.
      freeFrom: SAMPLE_FOOD_VOCABULARY.allergens
        .map((word) => word.code)
        .filter((code) => !mayContainOf(id).includes(code)),
      diets: ['low-sugar', 'low-salt'],
    };
  }
  return {
    kind: 'shown',
    food: {
      offers,
      asked: offerIds.map((id) => id.toLowerCase()),
      panel: {
        basis: 'per-100g',
        servingSize: 150,
        nutrition: {
          energy: 790,
          protein: 19.5,
          fatTotal: 12,
          fatSaturated: 3.4,
          carbohydrate: 0,
          sugars: 0,
          sodium: 70,
        },
        ingredients: 'Chicken (100%).',
      },
    },
  };
}
