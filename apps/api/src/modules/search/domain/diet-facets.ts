import { FOOD_FACTS_ATTRIBUTES } from '@mondapac/shared-kernel';

/**
 * The diet and allergen facets of a document (diet and allergen plan, DA2 part 3). They come only
 * from catalog's buyer-facing facts (`dietFacts`), never from the raw attribute values: a raw
 * "gluten-free" still under review must not be found by a diet filter. So a facet of a Food facts
 * attribute that the attribute builder made is dropped ({@link withoutRawFoodFacets}).
 */
export const DIET_FACETS = {
  contains: 'food-contains',
  mayContain: 'food-may-contain',
  freeFrom: 'food-free-from',
  diet: 'food-diet',
  statement: 'food-statement',
} as const;

/** The facet of a complete allergen statement (shown, so reviewed or not needing review). */
export const STATEMENT_COMPLETE_FACET = `${DIET_FACETS.statement}=complete`;

const FOOD_FACET_PREFIXES = [
  ...new Set([...FOOD_FACTS_ATTRIBUTES, ...Object.values(DIET_FACETS)]),
].map((code) => `${code}=`);

/** True for a facet of a Food facts attribute, or one this file makes. Pure. */
export const isFoodFacet = (facet: string): boolean =>
  FOOD_FACET_PREFIXES.some((prefix) => facet.startsWith(prefix));

/** The attribute facets without any food facet (they are built from the diet facts only). Pure. */
export const withoutRawFoodFacets = (facets: readonly string[]): string[] =>
  facets.filter((facet) => !isFoodFacet(facet));

/**
 * The facets of one Offer's buyer-facing diet facts, or none when its product holds no food facts.
 * At most 23 allergen codes split over contains, may contain and free from (disjoint), the diet
 * labels and the statement: well under the document's facet limit. Pure.
 */
export function dietFacetsOf(
  facts:
    | {
        readonly contains: readonly string[];
        readonly mayContain: readonly string[];
        readonly statementComplete: boolean;
        readonly freeFrom: readonly string[];
        readonly diets: readonly string[];
      }
    | undefined,
): string[] {
  if (facts === undefined) return [];
  const facets = [
    ...facts.contains.map((code) => `${DIET_FACETS.contains}=${code}`),
    ...facts.mayContain.map((code) => `${DIET_FACETS.mayContain}=${code}`),
    ...facts.freeFrom.map((code) => `${DIET_FACETS.freeFrom}=${code}`),
    ...facts.diets.map((code) => `${DIET_FACETS.diet}=${code}`),
  ];
  if (facts.statementComplete) facets.push(STATEMENT_COMPLETE_FACET);
  return [...new Set(facets)];
}

/** The codes of the food filters a listing may offer (DA2 part 3b). */
export const FOOD_FILTER_CODES: readonly string[] = [DIET_FACETS.diet, DIET_FACETS.freeFrom];

/**
 * The share, in percent, of a scope's products whose allergen statement shows as complete (decision
 * P4: "Free from" is offered only at or above the Market's percent). A product counts once, however
 * many Offers it has. `null` for an empty scope or a read that was cut (`rows` null). Pure.
 */
export function statementCoverage(
  rows: readonly { readonly productId: string; readonly facets: readonly string[] }[] | null,
): number | null {
  if (rows === null) return null;
  const complete = new Map<string, boolean>();
  for (const row of rows) {
    const has = row.facets.includes(STATEMENT_COMPLETE_FACET);
    complete.set(row.productId, (complete.get(row.productId) ?? false) || has);
  }
  if (complete.size === 0) return null;
  const covered = [...complete.values()].filter(Boolean).length;
  return (covered * 100) / complete.size;
}
