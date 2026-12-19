import { ALLERGEN_CODES } from '@mondapac/shared-kernel';
import type { DietReviewDecision, FingerprintFacts } from './diet-review';
import { dietReviewReasonsOf, hasNoFoodFacts, permissiveFactsShown } from './diet-review';
import {
  checkFoodFacts,
  computedDietsOf,
  effectiveMayContain,
  type ComputedDietThresholds,
} from './food-facts';
import type { OfferHandling } from './offer-handling';

/**
 * The Offer handlings whose goods are opened, packed or made on the seller's site: the shop-level
 * "may contain" (decision P2) applies to them. Only a sealed original pack is closed to the shop's
 * kitchen; an Offer with no handling yet counts as handled on site (fail closed: more "may contain").
 */
export function handledOnSite(handling: OfferHandling | null): boolean {
  return handling !== 'SEALED_ORIGINAL';
}

/** What `dietFacts` answers for one Offer (diet and allergen plan section 7, DA2). */
export type DietFactsView =
  | { readonly recorded: false }
  | {
      readonly recorded: true;
      /** True when the permissive facts show: reviewed and approved, or no review needed. */
      readonly reviewed: boolean;
      /** Always shown (restrictive), in the Market's list order. */
      readonly contains: readonly string[];
      /** The product's own plus the shop level when handled on site, minus "contains". */
      readonly mayContain: readonly string[];
      /** The statement covers every mandatory allergen; false while not reviewed. */
      readonly statementComplete: boolean;
      /** The Market's allergens neither contained nor maybe contained; empty unless complete. */
      readonly freeFrom: readonly string[];
      /** Declared and computed diet labels; empty while not reviewed. */
      readonly diets: readonly string[];
    };

/** The review state of the product's CURRENT facts, as the queue holds it. */
export interface DietFactsReviewState {
  /** A row with the current fingerprint is open. */
  readonly openRow: boolean;
  /** The latest approve or reject of a row with the current fingerprint. */
  readonly latestDecision: DietReviewDecision | null;
}

/**
 * The buyer-facing diet facts of one Offer (pure). Restrictive facts ("contains", "may contain")
 * show at once; permissive ones ("free from", the complete statement, diet labels) only when
 * {@link permissiveFactsShown}. Whether the facts need review is worked out here, at read time,
 * from the same rules as the intake (Hassan on PR 1962): a product the intake has not reached yet
 * hides its permissive facts until it is reviewed. `sampleBucket` null (the sampler failed) counts
 * as drawn (fail closed). "Free from" lists only `offeredAllergens` (the Market's list); the
 * restrictive lists keep every known allergen code, in the shared list's order.
 */
export function dietFactsViewOf(input: {
  readonly facts: FingerprintFacts;
  readonly review: DietFactsReviewState;
  readonly sampleBucket: number | null;
  readonly shopLevel: readonly string[];
  readonly handling: OfferHandling | null;
  readonly offeredAllergens: readonly string[];
  readonly thresholds: ComputedDietThresholds;
}): DietFactsView {
  const { facts } = input;
  if (hasNoFoodFacts(facts)) return { recorded: false };
  const offered = (code: string) => input.offeredAllergens.includes(code);
  // Restrictive facts keep every known code, even one the Market no longer offers (an inactive
  // option the product still holds): hiding a declared allergen is never safe.
  const order = (codes: readonly string[]) =>
    (ALLERGEN_CODES as readonly string[]).filter((code) => codes.includes(code));
  const contains = order(facts.contains);
  const mayContain = order(
    effectiveMayContain(
      facts.mayContain,
      facts.contains,
      handledOnSite(input.handling) ? input.shopLevel : [],
    ),
  );
  const { warnings } = checkFoodFacts(facts, ALLERGEN_CODES);
  const needsReview =
    dietReviewReasonsOf({ facts, warnings, sampleBucket: input.sampleBucket ?? -1 }).length > 0;
  const reviewed = permissiveFactsShown({ needsReview, ...input.review });
  if (!reviewed) {
    return {
      recorded: true,
      reviewed,
      contains,
      mayContain,
      statementComplete: false,
      freeFrom: [],
      diets: [],
    };
  }
  const statementComplete = facts.statementComplete;
  return {
    recorded: true,
    reviewed,
    contains,
    mayContain,
    statementComplete,
    freeFrom: statementComplete
      ? input.offeredAllergens.filter(
          (code) => offered(code) && !contains.includes(code) && !mayContain.includes(code),
        )
      : [],
    diets: [...new Set([...facts.diet, ...computedDietsOf(facts, input.thresholds)])],
  };
}
