import { call, type ApiResult } from './customer-api.ts';

// The buyer's own food preferences (diet and allergen plan, DA5): `customers/me/food-preferences`
// through the same-origin relay. Health-related personal data: kept only after the buyer ticks the
// consent box of the current text, used only for their own shopping, never shown to a seller.
// Codes only travel; nothing here is logged.

/**
 * The version of the consent text this site shows (`account.food.consent-2`). The key carries the
 * number: a new text gets a new key, so a translation of the older text is never shown under the
 * new version (an untranslated text shows in English).
 */
export const FOOD_CONSENT_VERSION = 'food-preferences-2';

export type AvoidLevel = 'allergy' | 'preference';

export interface AvoidedAllergen {
  readonly code: string;
  readonly level: AvoidLevel;
}

export type FoodPreferences =
  | { readonly saved: false; readonly consentVersion: string }
  | {
      readonly saved: true;
      readonly consentVersion: string;
      /** ISO 8601 instants. */
      readonly consentedAt: string;
      readonly updatedAt: string;
      readonly allergens: readonly AvoidedAllergen[];
      readonly diets: readonly string[];
    };

const CODE = /^[a-z][a-z0-9-]{0,39}$/;
const VERSION = /^food-preferences-[1-9][0-9]{0,3}$/;
const LEVELS: ReadonlySet<string> = new Set(['allergy', 'preference']);
const MAX = 60;

const instant = (value: unknown): value is string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value));

/** The answer of the three routes, or undefined when any field is wrong. */
export function foodPreferencesOf(json: Record<string, unknown>): FoodPreferences | undefined {
  const version = json.consentVersion;
  if (typeof version !== 'string' || !VERSION.test(version)) return undefined;
  if (json.saved === false) return { saved: false, consentVersion: version };
  if (json.saved !== true || !instant(json.consentedAt) || !instant(json.updatedAt)) {
    return undefined;
  }
  if (!Array.isArray(json.allergens) || !Array.isArray(json.diets)) return undefined;
  if (json.allergens.length > MAX || json.diets.length > MAX) return undefined;
  const allergens: AvoidedAllergen[] = [];
  for (const entry of json.allergens as unknown[]) {
    if (typeof entry !== 'object' || entry === null) return undefined;
    const { code, level } = entry as Record<string, unknown>;
    if (typeof code !== 'string' || !CODE.test(code)) return undefined;
    if (typeof level !== 'string' || !LEVELS.has(level)) return undefined;
    allergens.push({ code, level: level as AvoidLevel });
  }
  const diets: string[] = [];
  for (const diet of json.diets as unknown[]) {
    if (typeof diet !== 'string' || !CODE.test(diet)) return undefined;
    diets.push(diet);
  }
  return {
    saved: true,
    consentVersion: version,
    consentedAt: json.consentedAt,
    updatedAt: json.updatedAt,
    allergens,
    diets,
  };
}

const PATH = 'customers/me/food-preferences';

/** `GET`: what is kept, or `saved: false` with the version a save must name. */
export function readMyFoodPreferences(): Promise<ApiResult<FoodPreferences>> {
  return call('GET', PATH, undefined, foodPreferencesOf);
}

/**
 * `PUT`: keeps these choices; sent only after the buyer ticked the consent box of
 * {@link FOOD_CONSENT_VERSION}. 422 `customers.food-consent-required` when the text changed.
 */
export function saveMyFoodPreferences(input: {
  readonly allergens: readonly AvoidedAllergen[];
  readonly diets: readonly string[];
}): Promise<ApiResult<FoodPreferences>> {
  return call(
    'PUT',
    PATH,
    {
      consent: true,
      consentVersion: FOOD_CONSENT_VERSION,
      allergens: input.allergens.map(({ code, level }) => ({ code, level })),
      diets: [...input.diets],
    },
    foodPreferencesOf,
  );
}

/** `DELETE`: removes them, which withdraws the consent. */
export function removeMyFoodPreferences(): Promise<ApiResult<FoodPreferences>> {
  return call('DELETE', PATH, undefined, foodPreferencesOf);
}
