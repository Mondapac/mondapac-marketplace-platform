// The words of the buyer's food preferences (diet and allergen plan, DA5): what
// `GET catalog/food-vocabulary` answers, checked here, and the sample list the page shows while the
// API is off. Pure, so the server page and the tests share it.

export interface FoodWord {
  readonly code: string;
  readonly name: string;
}

export interface FoodGroup {
  readonly code: string;
  /** The members the Market lists, in its order. */
  readonly members: readonly string[];
}

export interface FoodVocabulary {
  /** The Market's legal allergen list, in its order. */
  readonly allergens: readonly FoodWord[];
  readonly groups: readonly FoodGroup[];
  /** The diets a seller declares, in the order offered. */
  readonly diets: readonly FoodWord[];
  /** Diets worked out from the nutrition panel; named by this site's messages. */
  readonly computedDiets: readonly string[];
}

const CODE = /^[a-z][a-z0-9-]{0,39}$/;
/** The allergen groups this site has words for; a buyer may avoid a whole group. */
export const FOOD_GROUP_CODES = ['tree-nuts'] as const;
const KNOWN_GROUPS: ReadonlySet<string> = new Set(FOOD_GROUP_CODES);
const MAX_WORDS = 60;
/** The computed diets this site has words for; an unknown one is left out. */
export const COMPUTED_DIETS = ['low-sugar', 'low-salt', 'low-carb'] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Room for a translated name and the default-locale name the API puts behind it. */
export const MAX_FOOD_NAME = 400;

function wordsOf(value: unknown): FoodWord[] | null {
  if (!Array.isArray(value) || value.length > MAX_WORDS) return null;
  const words: FoodWord[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.code !== 'string' || !CODE.test(entry.code)) return null;
    if (typeof entry.name !== 'string') return null;
    const name = entry.name.replace(/\p{C}/gu, '').trim().slice(0, MAX_FOOD_NAME);
    if (name === '' || words.some((w) => w.code === entry.code)) return null;
    words.push({ code: entry.code, name });
  }
  return words;
}

/** The answer of `GET catalog/food-vocabulary`, or null when any part is not what it should be. */
export function foodVocabularyOf(body: unknown): FoodVocabulary | null {
  if (!isRecord(body)) return null;
  const allergens = wordsOf(body.allergens);
  const diets = wordsOf(body.diets);
  if (allergens === null || diets === null) return null;
  if (!Array.isArray(body.groups) || !Array.isArray(body.computedDiets)) return null;
  const listed = new Set(allergens.map((a) => a.code));
  const groups: FoodGroup[] = [];
  for (const group of body.groups) {
    if (!isRecord(group) || typeof group.code !== 'string' || !CODE.test(group.code)) return null;
    if (!Array.isArray(group.members)) return null;
    const members = group.members.filter(
      (m): m is string => typeof m === 'string' && listed.has(m),
    );
    // Only groups this site has a name for (messages `account.food.group-*`).
    if (members.length > 0 && KNOWN_GROUPS.has(group.code))
      groups.push({ code: group.code, members });
  }
  const computed = new Set(body.computedDiets);
  return {
    allergens,
    groups,
    diets,
    computedDiets: COMPUTED_DIETS.filter((code) => computed.has(code)),
  };
}

/** The sample store's list (Australia's legal list, English): shown while the API is off. */
export const SAMPLE_FOOD_VOCABULARY: FoodVocabulary = {
  allergens: [
    ['peanut', 'Peanut'],
    ['almond', 'Almond'],
    ['brazil-nut', 'Brazil nut'],
    ['cashew', 'Cashew'],
    ['hazelnut', 'Hazelnut'],
    ['macadamia', 'Macadamia'],
    ['pecan', 'Pecan'],
    ['pine-nut', 'Pine nut'],
    ['pistachio', 'Pistachio'],
    ['walnut', 'Walnut'],
    ['milk', 'Milk'],
    ['egg', 'Egg'],
    ['sesame', 'Sesame'],
    ['soy', 'Soy'],
    ['fish', 'Fish'],
    ['crustacean', 'Crustacean'],
    ['mollusc', 'Mollusc'],
    ['lupin', 'Lupin'],
    ['wheat', 'Wheat'],
    ['gluten', 'Gluten (barley, rye, oats)'],
    ['sulphites', 'Sulphites (10 mg/kg or more)'],
  ].map(([code, name]) => ({ code: code!, name: name! })),
  groups: [
    {
      code: 'tree-nuts',
      members: [
        'almond',
        'brazil-nut',
        'cashew',
        'hazelnut',
        'macadamia',
        'pecan',
        'pine-nut',
        'pistachio',
        'walnut',
      ],
    },
  ],
  diets: [
    { code: 'vegetarian', name: 'Vegetarian' },
    { code: 'no-animal-ingredients', name: 'No animal ingredients' },
    { code: 'gluten-free', name: 'Gluten free' },
    { code: 'lactose-free', name: 'Lactose free' },
  ],
  computedDiets: COMPUTED_DIETS,
};
