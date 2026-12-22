import {
  ALLERGEN_CODES,
  ALLERGEN_GROUPS,
  COMPUTED_DIETS,
  DECLARED_DIETS,
} from '@mondapac/shared-kernel';
import type { BasketCandidate } from './plan-basket';

/**
 * The diet constraint of a basket plan (buyer assistant stage 5, S5-B; diet and allergen plan
 * sections 7 and 11). It filters the search results of each list line BEFORE the planner picks,
 * so a product that is not known to fit is never picked, offered or swapped in. Pure and
 * fail-closed: the facts come only from catalog's `dietFacts` (never model text, ADR-0019 R1), and
 * a product whose facts are missing, not recorded or not reviewed is left out, never shown as fit.
 *
 * An allergy is never relaxed. A preference from the buyer's saved profile (DA5) is applied unless
 * the buyer asked to relax it for this plan. What the buyer says in the conversation counts as an
 * allergy: the assistant cannot tell an allergy from a wish, and leaving out more is the safe side.
 */

/** Allergen codes and allergen groups (tree nuts) a buyer may ask to avoid. */
export const AVOIDABLE_ALLERGENS: readonly string[] = Object.freeze([
  ...ALLERGEN_CODES,
  ...Object.keys(ALLERGEN_GROUPS),
]);
/** Diet codes a buyer may ask for: declared by the seller, or worked out from the panel. */
export const BASKET_DIETS: readonly string[] = Object.freeze([
  ...DECLARED_DIETS,
  ...COMPUTED_DIETS,
]);
/** The most codes of one kind a plan request may carry. */
export const MAX_DIET_CODES = AVOIDABLE_ALLERGENS.length;

/** What the model passes for the buyer's words in this conversation (codes from fixed lists). */
export interface DietRequest {
  readonly avoidAllergens: readonly string[];
  readonly diets: readonly string[];
  /** Saved preferences the buyer asked to set aside for this plan; an allergy is never relaxed. */
  readonly relax: readonly string[];
}

/** The buyer's saved food preferences, as customers answered them (DA5, with consent). */
export interface SavedFoodProfile {
  readonly allergens: readonly {
    readonly code: string;
    readonly level: 'allergy' | 'preference';
  }[];
  readonly diets: readonly string[];
}

export type DietSource = 'profile' | 'conversation';

/** One allergen the plan avoids, with where it came from and whether it may be relaxed. */
export interface AvoidedAllergen {
  readonly code: string;
  readonly level: 'allergy' | 'preference';
  readonly source: DietSource;
}

export interface WantedDiet {
  readonly code: string;
  readonly source: DietSource;
}

/** The constraint the filter applies, after the profile and the request are merged. */
export interface DietConstraint {
  readonly allergens: readonly AvoidedAllergen[];
  readonly diets: readonly WantedDiet[];
  /** Saved preferences set aside for this plan (shown to the buyer as relaxed chips). */
  readonly relaxed: readonly string[];
}

/** The diet facts of one Offer, as catalog's `dietFacts` answers them (codes only). */
export type DietFacts =
  | { readonly recorded: false }
  | {
      readonly recorded: true;
      readonly reviewed: boolean;
      readonly contains: readonly string[];
      readonly mayContain: readonly string[];
      readonly statementComplete: boolean;
      readonly freeFrom: readonly string[];
      readonly diets: readonly string[];
    };

/**
 * Why an Offer was left out. `not-recorded`: its facts are missing, not reviewed, or the allergen
 * statement is not complete, so nothing can be said. `not-matching`: the facts say it contains or
 * may contain an allergen to avoid, or it does not carry a wanted diet.
 */
export type DietExclusion = 'not-recorded' | 'not-matching';

/** What the buyer sees of the constraint on the basket card (codes; labels are the storefront's). */
export interface BasketDietSummary {
  readonly allergens: readonly AvoidedAllergen[];
  readonly diets: readonly WantedDiet[];
  readonly relaxed: readonly string[];
  /** Distinct products left out because their facts are missing or not complete. */
  readonly excludedNotRecorded: number;
  /** Distinct products left out because their facts do not fit. */
  readonly excludedNotMatching: number;
  /** List lines (indexes) that lost at least one search result to the filter. */
  readonly filteredLines: readonly number[];
  /**
   * `used`: the saved profile was applied; `none`: a signed-in buyer with no saved profile (the
   * card may offer to save one); `guest`: no account, the constraint lives in this conversation.
   */
  readonly profile: 'used' | 'none' | 'guest';
  /** Always true: the card shows the fixed "check the label on the pack" line. */
  readonly checkLabel: true;
}

const unique = (codes: readonly string[]) => [...new Set(codes)];

/**
 * The constraint of one plan: the saved profile (its allergies always, its preferences unless
 * relaxed) plus what the buyer asked in this conversation (always, as an allergy). Unknown codes
 * are dropped (the request was checked against the same lists). Null when nothing is asked.
 */
export function dietConstraintOf(
  profile: SavedFoodProfile | null,
  request: DietRequest | null,
): DietConstraint | null {
  const relaxable = new Set<string>();
  const allergens = new Map<string, AvoidedAllergen>();
  const diets = new Map<string, WantedDiet>();
  const relaxedWanted = new Set(request?.relax ?? []);
  const relaxed: string[] = [];

  for (const entry of profile?.allergens ?? []) {
    if (!AVOIDABLE_ALLERGENS.includes(entry.code)) continue;
    if (entry.level === 'preference') {
      relaxable.add(entry.code);
      if (relaxedWanted.has(entry.code)) {
        relaxed.push(entry.code);
        continue;
      }
    }
    allergens.set(entry.code, { code: entry.code, level: entry.level, source: 'profile' });
  }
  for (const code of profile?.diets ?? []) {
    if (!BASKET_DIETS.includes(code)) continue;
    relaxable.add(code);
    if (relaxedWanted.has(code)) {
      relaxed.push(code);
      continue;
    }
    diets.set(code, { code, source: 'profile' });
  }
  for (const code of unique(request?.avoidAllergens ?? [])) {
    if (!AVOIDABLE_ALLERGENS.includes(code)) continue;
    // What the buyer says now counts as an allergy, even over a relaxed saved preference.
    allergens.set(code, {
      code,
      level: 'allergy',
      source: allergens.get(code)?.source ?? 'conversation',
    });
    const at = relaxed.indexOf(code);
    if (at >= 0) relaxed.splice(at, 1);
  }
  for (const code of unique(request?.diets ?? [])) {
    if (!BASKET_DIETS.includes(code)) continue;
    if (!diets.has(code)) diets.set(code, { code, source: 'conversation' });
    const at = relaxed.indexOf(code);
    if (at >= 0) relaxed.splice(at, 1);
  }
  if (allergens.size === 0 && diets.size === 0 && relaxed.length === 0) return null;
  const order = (codes: readonly string[], all: readonly string[]) =>
    all.filter((code) => codes.includes(code));
  return {
    allergens: order([...allergens.keys()], AVOIDABLE_ALLERGENS).map((code) =>
      allergens.get(code)!,
    ),
    diets: order([...diets.keys()], BASKET_DIETS).map((code) => diets.get(code)!),
    relaxed: order(unique(relaxed), [...AVOIDABLE_ALLERGENS, ...BASKET_DIETS]),
  };
}

/** The single allergens a code stands for (a group stands for its members). */
function membersOf(code: string): readonly string[] {
  return ALLERGEN_GROUPS[code] ?? [code];
}

/**
 * Whether one Offer fits the constraint, or why not. An allergen counts as absent only when the
 * reviewed, complete statement lists it as "free from"; a diet only when the reviewed facts carry
 * it. Anything less is `not-recorded` (fail closed: never "free from" on a guess).
 */
export function dietFitOf(
  facts: DietFacts | undefined,
  constraint: DietConstraint,
): DietExclusion | null {
  // Nothing left to check (every saved preference set aside): every product stays.
  if (constraint.allergens.length === 0 && constraint.diets.length === 0) return null;
  if (facts === undefined || !facts.recorded) return 'not-recorded';
  let unknown = false;
  for (const { code } of constraint.allergens) {
    for (const member of membersOf(code)) {
      // Restrictive facts show even before review: a declared allergen always excludes.
      if (facts.contains.includes(member) || facts.mayContain.includes(member)) {
        return 'not-matching';
      }
      if (!facts.reviewed || !facts.statementComplete || !facts.freeFrom.includes(member)) {
        unknown = true;
      }
    }
  }
  for (const { code } of constraint.diets) {
    if (!facts.reviewed) unknown = true;
    else if (!facts.diets.includes(code)) return 'not-matching';
  }
  return unknown ? 'not-recorded' : null;
}

/**
 * The search results of every line, minus the Offers that do not fit, in the search's order and
 * as the same objects (other fields pass through unchanged), and the summary for the card.
 */
export function applyDietConstraint(
  candidates: readonly (readonly BasketCandidate[])[],
  facts: ReadonlyMap<string, DietFacts>,
  constraint: DietConstraint,
  profile: BasketDietSummary['profile'],
): {
  readonly candidates: readonly (readonly BasketCandidate[])[];
  readonly summary: BasketDietSummary;
} {
  const notRecorded = new Set<string>();
  const notMatching = new Set<string>();
  const filteredLines: number[] = [];
  const kept = candidates.map((results, index) => {
    const fitting = results.filter((candidate) => {
      const exclusion = dietFitOf(facts.get(candidate.offerId), constraint);
      if (exclusion === 'not-recorded') notRecorded.add(candidate.productId);
      if (exclusion === 'not-matching') notMatching.add(candidate.productId);
      return exclusion === null;
    });
    if (fitting.length < results.length) filteredLines.push(index);
    return fitting;
  });
  for (const id of notMatching) notRecorded.delete(id);
  return {
    candidates: kept,
    summary: {
      allergens: constraint.allergens,
      diets: constraint.diets,
      relaxed: constraint.relaxed,
      excludedNotRecorded: notRecorded.size,
      excludedNotMatching: notMatching.size,
      filteredLines,
      profile,
      checkLabel: true,
    },
  };
}
