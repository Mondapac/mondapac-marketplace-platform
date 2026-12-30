import {
  ALLERGEN_CODES,
  ALLERGEN_GROUPS,
  COMPUTED_DIETS,
  DECLARED_DIETS,
  err,
  ok,
} from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import type { FieldProblem } from './address';

// The buyer's food preferences (diet and allergen plan, DA5; decisions ت۷ and P3). Health-related
// personal data: kept only after the buyer's explicit consent, sealed under the account's subject
// key, never shown to a seller or an admin, never used for "For you", promotions or analytics, and
// erased with the account. The content is codes only (no free text), so it never carries a word
// the buyer typed.

/**
 * How strictly an allergen is avoided (P3). `allergy`: both "Contains" and "May contain" clash
 * (cart warning; an order substitution must never bring it in). `preference`: only "Contains"
 * clashes.
 */
export const AVOID_LEVELS = ['allergy', 'preference'] as const;
export type AvoidLevel = (typeof AVOID_LEVELS)[number];

/** The diets a buyer may follow: the declared ones and the ones computed from the nutrition panel. */
export const PREFERENCE_DIETS: readonly string[] = [...DECLARED_DIETS, ...COMPUTED_DIETS];

/**
 * The allergen codes a buyer may name: every code of the shared list and every group of it
 * (`tree-nuts`). A reader expands a group with `ALLERGEN_GROUPS`.
 */
export const PREFERENCE_ALLERGENS: readonly string[] = [
  ...ALLERGEN_CODES,
  ...Object.keys(ALLERGEN_GROUPS),
];

/** The most allergens one profile holds (every code and group once). */
export const FOOD_ALLERGENS_MAX = PREFERENCE_ALLERGENS.length;

/**
 * The version of the consent text the buyer agrees to. A new text gets a new version; a save
 * that names another version is refused, so every stored consent names the text the buyer saw.
 */
export const FOOD_CONSENT_VERSION = 'food-preferences-2';

/** Every version a kept consent may name, oldest first. A kept version is never raised in code. */
export const FOOD_CONSENT_VERSIONS = ['food-preferences-1', FOOD_CONSENT_VERSION] as const;

/** What another module may ask the profile for; each needs a consent whose text named it. */
export const FOOD_PROFILE_PURPOSES = ['assistant-basket'] as const;
export type FoodProfilePurpose = (typeof FOOD_PROFILE_PURPOSES)[number];

/**
 * The consent texts that cover each purpose, as an exact list: a new text is added here by hand.
 * `food-preferences-1` named only the warnings while the buyer shops (which the buyer's own page
 * reads as its owner); `food-preferences-2` also names the basket the assistant plans.
 */
const CONSENT_COVERS: Readonly<Record<FoodProfilePurpose, ReadonlySet<string>>> = {
  'assistant-basket': new Set(['food-preferences-2']),
};

/** Whether a kept consent covers this use; an unknown version or purpose does not. */
export const consentCovers = (version: string, purpose: FoodProfilePurpose): boolean =>
  Object.hasOwn(CONSENT_COVERS, purpose) && CONSENT_COVERS[purpose].has(version);

/**
 * Where the consent was given: the account page, or (later) the assistant's "save this?" question.
 * The HTTP route never takes it from the body (always `account`); the assistant passes it in code.
 */
export const FOOD_CONSENT_SOURCES = ['account', 'assistant'] as const;
export type FoodConsentSource = (typeof FOOD_CONSENT_SOURCES)[number];

export interface AvoidedAllergen {
  readonly code: string;
  readonly level: AvoidLevel;
}

/** The sealed part of a profile: codes only, in the shared lists' order. */
export interface FoodPreferencesContent {
  readonly allergens: readonly AvoidedAllergen[];
  readonly diets: readonly string[];
}

export interface FoodConsent {
  readonly version: typeof FOOD_CONSENT_VERSION;
  readonly source: FoodConsentSource;
}

const problem = (path: string, code: string): FieldProblem => ({ path, code });

function parseAllergens(value: unknown, problems: FieldProblem[]): AvoidedAllergen[] {
  if (!Array.isArray(value)) {
    problems.push(problem('allergens', 'type'));
    return [];
  }
  if (value.length > FOOD_ALLERGENS_MAX) {
    problems.push(problem('allergens', 'size'));
    return [];
  }
  const levels = new Map<string, AvoidLevel>();
  value.forEach((entry: unknown, index) => {
    const path = `allergens.${index}`;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      problems.push(problem(path, 'type'));
      return;
    }
    const keys = Object.keys(entry);
    if (keys.some((key) => key !== 'code' && key !== 'level')) {
      problems.push(problem(path, 'unknown-field'));
      return;
    }
    const { code, level } = entry as { code?: unknown; level?: unknown };
    if (typeof code !== 'string' || !PREFERENCE_ALLERGENS.includes(code)) {
      problems.push(problem(`${path}.code`, 'unknown'));
      return;
    }
    if (typeof level !== 'string' || !(AVOID_LEVELS as readonly string[]).includes(level)) {
      problems.push(problem(`${path}.level`, 'unknown'));
      return;
    }
    if (levels.has(code)) {
      problems.push(problem(`${path}.code`, 'duplicate'));
      return;
    }
    levels.set(code, level as AvoidLevel);
  });
  return PREFERENCE_ALLERGENS.filter((code) => levels.has(code)).map((code) => ({
    code,
    level: levels.get(code) as AvoidLevel,
  }));
}

function parseDiets(value: unknown, problems: FieldProblem[]): string[] {
  if (!Array.isArray(value)) {
    problems.push(problem('diets', 'type'));
    return [];
  }
  if (value.length > PREFERENCE_DIETS.length) {
    problems.push(problem('diets', 'size'));
    return [];
  }
  const seen = new Set<string>();
  value.forEach((code: unknown, index) => {
    if (typeof code !== 'string' || !PREFERENCE_DIETS.includes(code)) {
      problems.push(problem(`diets.${index}`, 'unknown'));
    } else if (seen.has(code)) {
      problems.push(problem(`diets.${index}`, 'duplicate'));
    } else {
      seen.add(code);
    }
  });
  return PREFERENCE_DIETS.filter((code) => seen.has(code));
}

/**
 * Parses the content of a save: `allergens` (each a known code or group once, with its level) and
 * `diets` (each a known diet once). Both lists are required; a profile with neither is refused
 * (`empty`), as the buyer removes a profile instead. A value is never echoed in a problem.
 */
export function parseFoodPreferences(
  input: Readonly<Record<string, unknown>>,
): Result<FoodPreferencesContent, readonly FieldProblem[]> {
  const problems: FieldProblem[] = [];
  const allergens = parseAllergens(input.allergens, problems);
  const diets = parseDiets(input.diets, problems);
  if (problems.length === 0 && allergens.length === 0 && diets.length === 0) {
    problems.push(problem('allergens', 'empty'));
  }
  return problems.length > 0 ? err(problems) : ok({ allergens, diets });
}

/**
 * Parses the consent of a save: `consent` must be literally `true` and `consentVersion` the
 * current text's version; `consentSource` is optional (`account` when absent). Anything else is
 * `null`: the save is refused as `customers.food-consent-required`.
 */
export function parseFoodConsent(input: Readonly<Record<string, unknown>>): FoodConsent | null {
  if (input.consent !== true || input.consentVersion !== FOOD_CONSENT_VERSION) return null;
  const source = input.consentSource ?? 'account';
  if (typeof source !== 'string' || !(FOOD_CONSENT_SOURCES as readonly string[]).includes(source)) {
    return null;
  }
  return { version: FOOD_CONSENT_VERSION, source: source as FoodConsentSource };
}

/** The canonical JSON that is sealed: the same profile is always the same text. */
export const foodPreferencesToJson = (content: FoodPreferencesContent): string =>
  JSON.stringify({
    allergens: content.allergens.map(({ code, level }) => ({ code, level })),
    diets: [...content.diets],
  });

/** An opened profile, and whether every stored code is still known and the text well formed. */
export interface StoredFoodPreferences {
  readonly content: FoodPreferencesContent;
  /**
   * False when the text was malformed or a stored code is no longer in the current lists: the
   * owner still sees what is left, but another module's read fails closed (an allergy is never
   * silently dropped from a cart warning).
   */
  readonly intact: boolean;
}

const isAvoided = (entry: unknown): entry is AvoidedAllergen =>
  typeof entry === 'object' &&
  entry !== null &&
  PREFERENCE_ALLERGENS.includes((entry as AvoidedAllergen).code) &&
  (AVOID_LEVELS as readonly string[]).includes((entry as AvoidedAllergen).level);

/** Reads an opened profile back; see {@link StoredFoodPreferences.intact}. */
export function readStoredFoodPreferences(json: string): StoredFoodPreferences {
  const broken: StoredFoodPreferences = { content: { allergens: [], diets: [] }, intact: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return broken;
  }
  if (typeof parsed !== 'object' || parsed === null) return broken;
  const { allergens, diets } = parsed as { allergens?: unknown; diets?: unknown };
  if (!Array.isArray(allergens) || !Array.isArray(diets)) return broken;
  const keptAllergens = allergens.filter(isAvoided).map(({ code, level }) => ({ code, level }));
  const keptDiets = diets.filter((code): code is string =>
    PREFERENCE_DIETS.includes(code as string),
  );
  return {
    content: { allergens: keptAllergens, diets: keptDiets },
    intact: keptAllergens.length === allergens.length && keptDiets.length === diets.length,
  };
}
