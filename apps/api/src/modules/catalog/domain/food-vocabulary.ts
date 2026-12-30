import { ALLERGEN_CODES, ALLERGEN_GROUPS, COMPUTED_DIETS, DECLARED_DIETS } from './food-facts';

/**
 * The words a buyer picks food preferences from (diet and allergen plan, DA5; read by the
 * storefront and by DA4): the Market's legal allergen list and declared diets in the order the
 * Market's Food facts attributes offer them, each named in the buyer's language, the allergen
 * groups a filter offers (tree nuts), and the diets worked out from the nutrition panel. Built from
 * the published options of `food-contains` and `food-diet`; only codes the platform knows
 * (shared-kernel `food-facts.ts`) and only active, not merged options are answered, so an option an
 * admin added by hand never reaches a buyer's profile.
 */

/** One option of a published attribute revision, as the reader gives it. */
export interface VocabularyOption {
  readonly code: string;
  readonly labels: Readonly<Record<string, unknown>>;
  readonly active: boolean;
  readonly position: number;
  readonly mergedInto: string | null;
}

export interface FoodVocabularyEntry {
  readonly code: string;
  readonly name: string;
}

export interface FoodVocabularyGroup {
  readonly code: string;
  /** The members the Market lists, in the Market's order; a group with none is left out. */
  readonly members: readonly string[];
}

export interface FoodVocabulary {
  /** The locale the names are in (after the fallback to the Market's default). */
  readonly locale: string;
  readonly defaultLocale: string;
  readonly allergens: readonly FoodVocabularyEntry[];
  readonly groups: readonly FoodVocabularyGroup[];
  readonly diets: readonly FoodVocabularyEntry[];
  /** Diets worked out from the nutrition panel; the buyer site names them itself. */
  readonly computedDiets: readonly string[];
}

/** The text of `labels` in `locale`, else in `fallback`, else in any English locale, else null. */
export function vocabularyName(
  labels: Readonly<Record<string, unknown>>,
  locale: string,
  fallback: string,
): string | null {
  const text = (key: string): string | null => {
    const value = labels[key];
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
  };
  const exact = text(locale) ?? text(fallback);
  if (exact !== null) return exact;
  for (const key of Object.keys(labels).sort()) {
    if (key === 'en' || key.startsWith('en-')) {
      const english = text(key);
      if (english !== null) return english;
    }
  }
  return null;
}

/**
 * The name a buyer reads. A translated name always carries the name in the Market's default locale
 * behind it ("شیر / Milk"): a wrong word for an allergen or a diet can hurt somebody, and the words
 * on the pack are in that language. It holds for every translation, reviewed or not, so no read of
 * a review state can leave it out.
 */
function buyerName(option: VocabularyOption, locale: string, fallback: string): string {
  const original = vocabularyName(option.labels, fallback, fallback) ?? option.code;
  const name = vocabularyName(option.labels, locale, fallback) ?? option.code;
  return name === original ? name : `${name} / ${original}`;
}

function entries(
  options: readonly VocabularyOption[],
  known: readonly string[],
  locale: string,
  fallback: string,
): FoodVocabularyEntry[] {
  return [...options]
    .filter((option) => option.active && option.mergedInto === null && known.includes(option.code))
    .sort((a, b) => a.position - b.position || (a.code < b.code ? -1 : 1))
    .filter((option, index, list) => list.findIndex((o) => o.code === option.code) === index)
    .map((option) => ({
      code: option.code,
      name: buyerName(option, locale, fallback),
    }));
}

/**
 * The vocabulary from the published options of the two attributes; `null` options (no published
 * definition in this Market) give an empty list, never an error: a Market without food data
 * offers nothing to pick.
 */
export function buildFoodVocabulary(input: {
  readonly contains: readonly VocabularyOption[] | null;
  readonly diet: readonly VocabularyOption[] | null;
  readonly locale: string;
  readonly defaultLocale: string;
}): FoodVocabulary {
  const { locale, defaultLocale } = input;
  const allergens = entries(input.contains ?? [], ALLERGEN_CODES, locale, defaultLocale);
  const listed = allergens.map((entry) => entry.code);
  const groups = Object.entries(ALLERGEN_GROUPS)
    .map(([code, members]) => ({ code, members: listed.filter((c) => members.includes(c)) }))
    .filter((group) => group.members.length > 0);
  return {
    locale,
    defaultLocale,
    allergens,
    groups,
    diets: entries(input.diet ?? [], DECLARED_DIETS, locale, defaultLocale),
    computedDiets: [...COMPUTED_DIETS],
  };
}
