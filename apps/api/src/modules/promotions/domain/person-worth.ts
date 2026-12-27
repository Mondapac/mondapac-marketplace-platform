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

/**
 * The most of the platform's money one buyer can get from the promotion: every use that buyer has at
 * its full value, and never more than the whole budget (raising the budget is weighed again).
 * Zero for a promotion that anybody gets without a code, and for a test. Null when nothing bounds it.
 */
export function personWorthOf(terms: WorthTerms): bigint | null {
  if (terms.testMode) return 0n;
  if (!CODE_TYPES.includes(terms.type) && terms.segmentKind !== 'MANUAL_GROUP') return 0n;
  const share = BigInt(platformShareBps(terms.funding, terms.platformSplitBps));
  if (share === 0n) return 0n;
  const perUse = least(perUseOf(terms), terms.maxPerOrderMinor);
  // Without a limit for each customer, one buyer can use it as often as there are uses.
  const uses = terms.maxUsesPerCustomer ?? terms.maxTotalUses;
  const worth = least(
    perUse === null || uses === null ? null : perUse * BigInt(uses),
    terms.budgetMinor,
  );
  // Rounded up: a part of a cent above the limit is above the limit.
  return worth === null ? null : (worth * share + 9_999n) / 10_000n;
}

/**
 * Whether the platform's promotion has to wait for a second admin. An edit asks only when it raises
 * what one buyer can get, so that a limit lowered later stops nothing that runs. `before` is null
 * for a new promotion and for one that is waiting: nobody has approved what it was.
 */
export function needsSecondAdmin(
  before: WorthTerms | null,
  after: WorthTerms,
  limitMinor: bigint,
): boolean {
  const now = personWorthOf(after);
  if (now !== null && now <= limitMinor) return false;
  if (before === null) return true;
  const was = personWorthOf(before);
  return was !== null && (now === null || now > was);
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
  /** The limit it was above. */
  readonly limitMinor: bigint;
  readonly currency: string;
  readonly status: PromotionApprovalStatus;
  readonly requestedBy: Id<'Account'>;
  readonly requestedAt: Temporal.Instant;
  readonly decidedBy: Id<'Account'> | null;
  readonly decidedAt: Temporal.Instant | null;
}
