import type { CallContext, Id } from '@mondapac/shared-kernel';

/**
 * The diet and allergen facts of an Offer as the index needs them (diet and allergen plan, DA2
 * part 3), from catalog's `dietFacts`: what shows to a buyer is catalog's rule, never search's.
 * The permissive facts (`statementComplete`, `freeFrom`, `diets`) are already empty or false
 * there until the facts are reviewed or need no review.
 */
export interface OfferDietIndexFacts {
  readonly contains: readonly string[];
  readonly mayContain: readonly string[];
  readonly statementComplete: boolean;
  readonly freeFrom: readonly string[];
  readonly diets: readonly string[];
}

/**
 * `null` means the answer could not be read; the caller throws, so the delivery or job is retried
 * rather than indexing an Offer without its allergens (an allergen filter would then miss it).
 */
export interface OfferDietSource {
  /** Per published Offer with food facts, its facts; an Offer absent: no food facts recorded. */
  dietFacts(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, OfferDietIndexFacts> | null>;
}

export const OFFER_DIET_SOURCE = Symbol('SEARCH_OFFER_DIET_SOURCE');
