import type { Id, Temporal } from '@mondapac/shared-kernel';
import { perUseOf } from './gift-coupon';
import { CODE_TYPES, platformShareBps, type PromotionDraft } from './promotion';

// A code, or an offer for a manual group of customers, can work like a gift: one admin makes it and
// hands it to one buyer. So what it may give ONE buyer of the platform's money is held to the limit
// of a gift. Above it the promotion waits for a second, different admin before it goes live.

/** What the worth of a promotion for one buyer is made of. */
type WorthTerms = Pick<
  PromotionDraft,
  | 'type'
  | 'segmentKind'
  | 'funding'
  | 'platformSplitBps'
  | 'reward'
  | 'capMinor'
  | 'maxPerOrderMinor'
  | 'maxUsesPerCustomer'
  | 'maxTotalUses'
  | 'budgetMinor'
  | 'testMode'
>;

const least = (...values: readonly (bigint | null)[]): bigint | null =>
  values.reduce(
    (min, value) => (value === null ? min : min === null || value < min ? value : min),
    null,
  );

/** How often one buyer can use it; null is without a limit. */
const usesOf = (terms: WorthTerms): number | null => terms.maxUsesPerCustomer ?? terms.maxTotalUses;

/** Every use one buyer has, at its full value; null when nothing but the budget bounds it. */
function allUsesOf(terms: WorthTerms): bigint | null {
  const perUse = least(perUseOf(terms), terms.maxPerOrderMinor);
  // Without a limit for each customer, one buyer can use it as often as there are uses.
  const uses = usesOf(terms);
  return perUse === null || uses === null ? null : perUse * BigInt(uses);
}

/** The platform's part, rounded up: a part of a cent above the limit is above the limit. */
function ofPlatform(terms: WorthTerms, amount: bigint | null): bigint | null {
  const share = BigInt(platformShareBps(terms.funding, terms.platformSplitBps));
  if (share === 0n) return 0n;
  return amount === null ? null : (amount * share + 9_999n) / 10_000n;
}

/**
 * The most of the platform's money one buyer can get from the promotion: every use that buyer has at
 * its full value, and never more than the whole budget (raising the budget is weighed again).
 * Zero for a promotion that anybody gets without a code, and for a test. Null when nothing bounds it.
 */
export function personWorthOf(terms: WorthTerms): bigint | null {
  if (terms.testMode) return 0n;
  if (!worksLikeGift(terms)) return 0n;
  return ofPlatform(terms, least(allUsesOf(terms), terms.budgetMinor));
}

/** What one buyer has from a promotion already: the platform's money, in how many uses. */
export interface BuyerUse {
  readonly receivedMinor: bigint;
  readonly uses: number;
}

/**
 * The most one buyer can have in the end: nothing yet and every use, or what a buyer has already and
 * the uses they have left at the new value. The budget holds for all of it.
 */
export function personTotalOf(terms: WorthTerms, buyers: readonly BuyerUse[]): bigint | null {
  const own = personWorthOf(terms);
  // It gives nobody anything by itself (a test, or everybody gets it), whoever used it.
  if (own === 0n) return 0n;
  const budget = ofPlatform(terms, terms.budgetMinor);
  const perUse = least(perUseOf(terms), terms.maxPerOrderMinor);
  const uses = usesOf(terms);
  let most = own;
  for (const buyer of buyers) {
    if (most === null) return null;
    const left = uses === null ? null : BigInt(Math.max(0, uses - buyer.uses));
    const more =
      left === 0n ? 0n : perUse === null || left === null ? null : ofPlatform(terms, perUse * left);
    const total = more === null ? budget : least(buyer.receivedMinor + more, budget);
    if (total === null || total > most) most = total;
  }
  return most;
}

/**
 * Whether the terms could give a buyer more than before, whoever used it: a larger use, more uses, a
 * larger budget or part of the platform, or the end of a test. When not, nobody's uses are read.
 */
export function mayGiveMore(before: WorthTerms, after: WorthTerms): boolean {
  if (before.testMode && !after.testMode) return true;
  const wider = (was: bigint | null, now: bigint | null) =>
    was !== null && (now === null || now > was);
  const uses = (terms: WorthTerms) => {
    const count = usesOf(terms);
    return count === null ? null : BigInt(count);
  };
  const perUse = (terms: WorthTerms) => least(perUseOf(terms), terms.maxPerOrderMinor);
  return (
    !worksLikeGift(before) ||
    wider(perUse(before), perUse(after)) ||
    wider(uses(before), uses(after)) ||
    wider(before.budgetMinor, after.budgetMinor) ||
    platformShareBps(after.funding, after.platformSplitBps) >
      platformShareBps(before.funding, before.platformSplitBps)
  );
}

/** Whether it works like a gift: a code, or an offer for a group made by hand. */
export const worksLikeGift = (terms: Pick<WorthTerms, 'type' | 'segmentKind'>): boolean =>
  CODE_TYPES.includes(terms.type) || terms.segmentKind === 'MANUAL_GROUP';

/**
 * Whether a change gives one buyer more than before. Every other change asks nobody, so a limit lowered
 * later stops nothing that runs.
 */
export function givesMore(
  before: WorthTerms,
  after: WorthTerms,
  buyers: readonly BuyerUse[],
): boolean {
  const was = personTotalOf(before, buyers);
  const now = personTotalOf(after, buyers);
  return was !== null && (now === null || now > was);
}

/** What one admin's promotions may give one buyer without a second admin. */
export interface PersonLimits {
  /** One promotion. */
  readonly one: bigint;
  /** All promotions of that admin together, in a calendar month. */
  readonly together: bigint;
}

/** A promotion weighed against the limits; `togetherMinor` holds its own worth too. */
export interface PersonWorth {
  readonly worthMinor: bigint;
  readonly togetherMinor: bigint;
}

export const isAboveLimits = (worth: PersonWorth, limits: PersonLimits): boolean =>
  worth.worthMinor > limits.one || worth.togetherMinor > limits.together;

/**
 * What an admin's promotion takes of the limit of all together: the most one buyer can have from it,
 * also of what they got before it was lowered. One that runs above the limit from before the limit
 * counts as the limit.
 */
export function countedWorthOf(
  terms: WorthTerms,
  buyers: readonly BuyerUse[],
  one: bigint,
): bigint {
  const most = personTotalOf(terms, buyers);
  return most === null || most > one ? one : most;
}

export const PROMOTION_APPROVAL_STATUSES = [
  'PENDING',
  'APPROVED',
  'DECLINED',
  // The promotion was changed while it waited: a new request, or none, took its place.
  'REPLACED',
] as const;
export type PromotionApprovalStatus = (typeof PROMOTION_APPROVAL_STATUSES)[number];

/** One time a promotion waited for a second admin, exactly as it stood then. */
export interface PromotionApprovalRecord {
  readonly id: Id<'PromotionApproval'>;
  readonly promotionId: Id<'Promotion'>;
  /** The most one buyer can get. */
  readonly worthMinor: bigint;
  readonly limitMinor: bigint;
  /** The most one buyer can get from this and the admin's other promotions together. */
  readonly togetherMinor: bigint;
  readonly togetherLimitMinor: bigint;
  /**
   * The budget asked for, of a promotion that runs on with the budget it has until this is approved;
   * null when the promotion itself waits.
   */
  readonly raisedBudgetMinor: bigint | null;
  readonly currency: string;
  readonly status: PromotionApprovalStatus;
  readonly requestedBy: Id<'Account'>;
  readonly requestedAt: Temporal.Instant;
  readonly decidedBy: Id<'Account'> | null;
  readonly decidedAt: Temporal.Instant | null;
}
