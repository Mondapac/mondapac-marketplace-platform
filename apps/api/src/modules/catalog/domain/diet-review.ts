import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { AttributeValues, Id, MarketId, Result } from '@mondapac/shared-kernel';
import {
  ALLERGEN_GROUPS,
  FOOD_FACTS_FIELDS,
  LEGAL_CLAIM_DIETS,
  foodFactsOf,
  type FoodFacts,
  type FoodFactsWarning,
} from './food-facts';

/**
 * The Diet review queue (diet and allergen plan section 8, decision ت۲; DA2): the food data an
 * admin checks by hand. A product's food facts go to the queue when they carry a legal content
 * claim (gluten-free, lactose-free), when the seller says the allergen statement is complete (that
 * is a "free from" claim on every high-risk allergen it does not list), when the energy does not
 * read against the macros, or when the keyed 5% sample draws them. Until an admin approves them
 * the product sells, and its restrictive facts ("contains", "may contain") show at once, but its
 * permissive ones ("free from", diet labels) stay hidden: `dietFacts` reads that from here.
 *
 * A review is bound to one set of facts by their fingerprint ({@link foodFactsFingerprintText}):
 * a later revision with the same facts needs no new review, a changed one opens a new row and
 * supersedes the open one. Codes only: no value, ingredient or note is ever logged or audited.
 */

/** Why food facts wait for a human. `label-mismatch` comes with the label read (DA2 part 4). */
export const DIET_REVIEW_REASONS = [
  'legal-claim',
  'high-risk-allergen',
  'animal-free-claim',
  'energy-mismatch',
  'sample',
  'buyer-report',
  'label-mismatch',
] as const;
export type DietReviewReason = (typeof DIET_REVIEW_REASONS)[number];

export const DIET_REVIEW_STATUSES = ['open', 'approved', 'rejected', 'superseded'] as const;
export type DietReviewStatus = (typeof DIET_REVIEW_STATUSES)[number];

/** The decisions an admin takes; `superseded` is the system's, when newer facts arrive. */
export const DIET_REVIEW_DECISIONS = ['approved', 'rejected'] as const;
export type DietReviewDecision = (typeof DIET_REVIEW_DECISIONS)[number];

/** Why an admin rejects: codes the seller is told, never free text to the seller. */
export const DIET_REVIEW_REJECT_REASONS = [
  'label-photo-missing',
  'label-photo-unreadable',
  'differs-from-label',
  'claim-not-supported',
  'other',
] as const;
export type DietReviewRejectReason = (typeof DIET_REVIEW_REJECT_REASONS)[number];

/**
 * The allergens behind most severe reactions (plan section 8: "high-risk allergens"). Tree nuts
 * are named one by one. A complete statement is checked whatever it lists (it also claims the
 * absence of the other mandatory allergens); this list is what the admin looks at first.
 */
export const HIGH_RISK_ALLERGENS: readonly string[] = Object.freeze([
  'peanut',
  ...(ALLERGEN_GROUPS['tree-nuts'] ?? []),
  'sesame',
  'fish',
  'crustacean',
  'mollusc',
  'milk',
  'egg',
]);

/** The sample of food facts with no other reason (decision ت۲): 5 in every 100. */
export const DIET_REVIEW_SAMPLE_PERCENT = 5;
/** A draw is one of 10,000 buckets (two decimals of resolution, as the Offer sample). */
export const DIET_REVIEW_SAMPLE_BUCKETS = 10_000;

/** The facts a fingerprint covers: the stored food facts plus the ingredients text. */
export interface FingerprintFacts extends FoodFacts {
  /** The ingredients as typed, or null. A changed text is changed facts (plan section 8c). */
  readonly ingredients: string | null;
}

/** The fingerprint facts of a product, read from its attribute values (lenient, as `foodFactsOf`). */
export function fingerprintFactsOf(values: AttributeValues): FingerprintFacts {
  const ingredients = values[FOOD_FACTS_FIELDS.ingredients];
  return {
    ...foodFactsOf(values),
    ingredients: typeof ingredients === 'string' && ingredients.length > 0 ? ingredients : null,
  };
}

/**
 * The canonical text of a product's food facts, the input of their fingerprint: lists sorted, the
 * nutrition rows in a fixed order, absent rows left out. Two revisions with the same facts give
 * the same text whatever order the seller ticked them in. Never logged (it holds the ingredients).
 */
export function foodFactsFingerprintText(facts: FingerprintFacts): string {
  const sorted = (list: readonly string[]) => [...new Set(list)].sort();
  const nutrition = Object.keys(facts.nutrition)
    .sort()
    .flatMap((key) => {
      const value = facts.nutrition[key as keyof typeof facts.nutrition];
      return value === undefined ? [] : [[key, value]];
    });
  return JSON.stringify([
    'food-facts.v1',
    sorted(facts.diet),
    sorted(facts.contains),
    sorted(facts.mayContain),
    facts.statementComplete,
    facts.basis,
    nutrition,
    facts.ingredients,
  ]);
}

/** True when the product holds no food fact at all: nothing to review, nothing to show. */
export function hasNoFoodFacts(facts: FingerprintFacts): boolean {
  return (
    facts.diet.length === 0 &&
    facts.contains.length === 0 &&
    facts.mayContain.length === 0 &&
    !facts.statementComplete &&
    facts.basis === null &&
    Object.values(facts.nutrition).every((value) => value === undefined) &&
    facts.ingredients === null
  );
}

/**
 * The reasons a set of facts waits for a human (empty: its permissive facts show at once). The
 * sample is drawn only for facts with no other reason, from `sampleBucket` (0 to 9,999, a keyed
 * draw over the product and the fingerprint: the same facts always draw the same way).
 */
export function dietReviewReasonsOf(input: {
  readonly facts: FoodFacts;
  readonly warnings: readonly FoodFactsWarning[];
  readonly sampleBucket: number;
}): readonly DietReviewReason[] {
  const { facts } = input;
  const reasons: DietReviewReason[] = [];
  if (facts.diet.some((diet) => (LEGAL_CLAIM_DIETS as readonly string[]).includes(diet))) {
    reasons.push('legal-claim');
  }
  // A complete statement is a "free from" claim on every mandatory allergen it leaves out (soy,
  // lupin and sulphites as much as the high-risk ones), so it is always checked (Hassan, PR 1962).
  if (facts.statementComplete) reasons.push('high-risk-allergen');
  // "No animal ingredients" reads as free from milk and egg to an allergic buyer.
  if (facts.diet.includes('no-animal-ingredients')) reasons.push('animal-free-claim');
  if (input.warnings.some((warning) => warning.code === 'food-facts.energy-mismatch')) {
    reasons.push('energy-mismatch');
  }
  if (reasons.length === 0 && isDietSampled(input.sampleBucket)) reasons.push('sample');
  return reasons;
}

/** Sampled when the bucket is under 5% of the buckets. A bucket out of range is sampled (fail closed). */
export function isDietSampled(bucket: number): boolean {
  if (!Number.isInteger(bucket) || bucket < 0 || bucket >= DIET_REVIEW_SAMPLE_BUCKETS) return true;
  return bucket < DIET_REVIEW_SAMPLE_PERCENT * (DIET_REVIEW_SAMPLE_BUCKETS / 100);
}

/** A `sha256:` and 64 hex digits fingerprint. */
export const FOOD_FACTS_HASH = /^sha256:[0-9a-f]{64}$/;

/** The longest admin note on a decision. Never logged, audited or shown to the seller. */
export const MAX_DIET_REVIEW_NOTE_CHARS = 2000;

export interface DietReviewState {
  readonly id: Id<'DietReview'>;
  readonly marketId: MarketId;
  readonly productId: Id<'Product'>;
  /** The owning seller of a SELLER product; null for a PLATFORM product. */
  readonly ownerSellerId: Id<'Seller'> | null;
  /** The published revision whose facts the row is about. */
  readonly revisionId: Id<'ProductRevision'>;
  readonly factsHash: string;
  readonly status: DietReviewStatus;
  /** Never empty; each reason once, in the order found. */
  readonly reasons: readonly DietReviewReason[];
  readonly openedAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  readonly decidedAt: Temporal.Instant | null;
  /** The admin of an approve or a reject; null when superseded (the system). */
  readonly decidedByAccountId: Id<'Account'> | null;
  readonly rejectReason: DietReviewRejectReason | null;
  /** The admin's note. Never logged, audited or shown to the seller. */
  readonly note: string | null;
  readonly version: number;
}

export type DietReviewRefusal =
  | { readonly code: 'diet-review.not-open' }
  | { readonly code: 'diet-review.invalid' }
  | { readonly code: 'diet-review.note-invalid' };

const isReason = (value: unknown): value is DietReviewReason =>
  (DIET_REVIEW_REASONS as readonly unknown[]).includes(value);

/**
 * One row of the Diet review queue: born `open` with its reasons; while open it may gain a reason
 * (a buyer report); decided once into `approved` or `rejected` by an admin, or `superseded` by the
 * system when newer facts are published. One open row per product (the partial unique). Every
 * change raises the version by one.
 */
export class DietReview {
  #state: DietReviewState;
  readonly #isNew: boolean;
  readonly #loadedVersion: number;

  private constructor(state: DietReviewState, isNew: boolean) {
    this.#state = Object.freeze(state);
    this.#isNew = isNew;
    this.#loadedVersion = state.version;
  }

  static open(input: {
    readonly id: Id<'DietReview'>;
    readonly marketId: MarketId;
    readonly productId: Id<'Product'>;
    readonly ownerSellerId: Id<'Seller'> | null;
    readonly revisionId: Id<'ProductRevision'>;
    readonly factsHash: string;
    readonly reasons: readonly DietReviewReason[];
    readonly now: Temporal.Instant;
  }): Result<DietReview, DietReviewRefusal> {
    const reasons = [...new Set(input.reasons)];
    if (reasons.length === 0 || !reasons.every(isReason))
      return err({ code: 'diet-review.invalid' });
    if (!FOOD_FACTS_HASH.test(input.factsHash)) return err({ code: 'diet-review.invalid' });
    return ok(
      new DietReview(
        {
          id: input.id,
          marketId: input.marketId,
          productId: input.productId,
          ownerSellerId: input.ownerSellerId,
          revisionId: input.revisionId,
          factsHash: input.factsHash,
          status: 'open',
          reasons: Object.freeze(reasons),
          openedAt: input.now,
          updatedAt: input.now,
          decidedAt: null,
          decidedByAccountId: null,
          rejectReason: null,
          note: null,
          version: 1,
        },
        true,
      ),
    );
  }

  static restore(state: DietReviewState): DietReview {
    return new DietReview(state, false);
  }

  /** Adds a reason to the open row; false when it is already there. */
  addReason(reason: DietReviewReason, now: Temporal.Instant): Result<boolean, DietReviewRefusal> {
    const state = this.#state;
    if (state.status !== 'open') return err({ code: 'diet-review.not-open' });
    if (!isReason(reason)) return err({ code: 'diet-review.invalid' });
    if (state.reasons.includes(reason)) return ok(false);
    this.#apply({
      reasons: Object.freeze([...state.reasons, reason]),
      updatedAt: later(now, state.updatedAt),
    });
    return ok(true);
  }

  /** An admin approves the facts: the permissive ones show from now on. The note is optional. */
  approve(input: {
    readonly accountId: Id<'Account'>;
    readonly note: string | null;
    readonly now: Temporal.Instant;
  }): Result<void, DietReviewRefusal> {
    if (this.#state.status !== 'open') return err({ code: 'diet-review.not-open' });
    if (input.note !== null && !validNote(input.note)) {
      return err({ code: 'diet-review.note-invalid' });
    }
    this.#decide('approved', input.accountId, null, input.note, input.now);
    return ok(undefined);
  }

  /** An admin rejects the facts: the permissive ones stay hidden until the seller changes them. */
  reject(input: {
    readonly accountId: Id<'Account'>;
    readonly reason: DietReviewRejectReason;
    readonly note: string | null;
    readonly now: Temporal.Instant;
  }): Result<void, DietReviewRefusal> {
    if (this.#state.status !== 'open') return err({ code: 'diet-review.not-open' });
    if (!(DIET_REVIEW_REJECT_REASONS as readonly string[]).includes(input.reason)) {
      return err({ code: 'diet-review.invalid' });
    }
    if (input.note !== null && !validNote(input.note)) {
      return err({ code: 'diet-review.note-invalid' });
    }
    this.#decide('rejected', input.accountId, input.reason, input.note, input.now);
    return ok(undefined);
  }

  /** Newer facts were published: the system closes the row without a decision. */
  supersede(now: Temporal.Instant): Result<void, DietReviewRefusal> {
    if (this.#state.status !== 'open') return err({ code: 'diet-review.not-open' });
    this.#decide('superseded', null, null, null, now);
    return ok(undefined);
  }

  #decide(
    status: Exclude<DietReviewStatus, 'open'>,
    accountId: Id<'Account'> | null,
    rejectReason: DietReviewRejectReason | null,
    note: string | null,
    now: Temporal.Instant,
  ): void {
    const at = later(now, this.#state.updatedAt);
    this.#apply({
      status,
      decidedAt: at,
      decidedByAccountId: accountId,
      rejectReason,
      note,
      updatedAt: at,
    });
  }

  #apply(patch: Partial<DietReviewState>): void {
    this.#state = Object.freeze({ ...this.#state, ...patch, version: this.#loadedVersion + 1 });
  }

  get state(): DietReviewState {
    return this.#state;
  }

  get loadedVersion(): number {
    return this.#loadedVersion;
  }

  get isNew(): boolean {
    return this.#isNew;
  }
}

function validNote(note: unknown): note is string {
  return (
    typeof note === 'string' && note.trim().length > 0 && note.length <= MAX_DIET_REVIEW_NOTE_CHARS
  );
}

/** Never earlier than `floor` (the times CHECK). */
function later(now: Temporal.Instant, floor: Temporal.Instant): Temporal.Instant {
  return Temporal.Instant.compare(now, floor) < 0 ? floor : now;
}

/**
 * Whether the permissive facts of a product may show (plan section 9, "pending review" rule), from
 * what the queue holds for its current fingerprint: never while a row is open, nor when the latest
 * decision on these very facts rejected them (also facts the rules alone send to no review, whose
 * row a buyer's report opened: DA2 part 4); otherwise when the facts needed no review, or the
 * latest decision approved them. Fail closed: anything the caller could not read counts as "not
 * approved".
 */
export function permissiveFactsShown(input: {
  readonly needsReview: boolean;
  readonly openRow: boolean;
  /** The latest approve or reject of a row with the current fingerprint, or null. */
  readonly latestDecision: DietReviewDecision | null;
}): boolean {
  if (input.openRow) return false;
  if (input.latestDecision === 'rejected') return false;
  if (!input.needsReview) return true;
  return input.latestDecision === 'approved';
}
