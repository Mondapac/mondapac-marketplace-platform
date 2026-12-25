import { parseId } from '@mondapac/shared-kernel';
import type { Id, Temporal } from '@mondapac/shared-kernel';
import { isPast, type CouponState } from './coupon';
import type { PromotionRecord } from './promotion';

// A code a customer has added to their account (marketing phase 1, PR 1.2). It is a note in their
// list: it takes no use of the code. A public code is kept as its text. A generated one is kept as
// its hash, so the customer's cart sends a reference instead; one for a single order becomes the
// account's alone (`exclusive`), one for several orders (a family card) stays good for everybody.

export interface SavedCode {
  readonly id: Id<'SavedCode'>;
  readonly customerAccountId: Id<'Account'>;
  readonly promotionId: Id<'Promotion'>;
  /** The text of a public code; null for a generated one. */
  readonly code: string | null;
  /** The hash of a generated code; null for a public one. */
  readonly codeHash: string | null;
  readonly savedAt: Temporal.Instant;
}

/** A saved code with the uses that hold: the customer's own, and a generated code's of everybody. */
export interface SavedCodeRecord extends SavedCode {
  /** A generated code's own limits and uses; null for a public one. */
  readonly limits: {
    readonly maxUses: number;
    readonly maxUsesPerAccount: number;
    readonly uses: number;
  } | null;
  /** The uses this customer's orders hold now, paid or not, and those of them that are paid. */
  readonly ownUses: number;
  readonly ownConfirmedUses: number;
}

/** How many of this customer's orders may use the code; null for no limit of their own. */
export const ownLimitOf = (
  saved: SavedCodeRecord,
  promotion: Pick<PromotionRecord, 'maxUsesPerCustomer'>,
): number | null => saved.limits?.maxUsesPerAccount ?? promotion.maxUsesPerCustomer;

/** The state of the code for this customer, in the words of a coupon; it is never `cancelled`. */
export function savedCodeStateOf(
  saved: SavedCodeRecord,
  promotion: Pick<PromotionRecord, 'endsAt' | 'maxUsesPerCustomer'>,
  now: Temporal.Instant,
): CouponState {
  const limit = ownLimitOf(saved, promotion);
  if (limit !== null && saved.ownConfirmedUses >= limit) return 'used';
  if (limit !== null && saved.ownUses >= limit) return 'held';
  const isUsedUp = saved.limits !== null && saved.limits.uses >= saved.limits.maxUses;
  return isUsedUp || isPast(promotion.endsAt, now) ? 'ended' : 'ready';
}

const REFERENCE = /^SAVED-([0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12})$/;

/**
 * What the customer's cart sends in the place of a saved generated code. Not a secret, as a
 * coupon's reference is not, and too long to be a public code as well.
 */
export const savedCodeReference = (id: Id<'SavedCode'>): string => `SAVED-${id.toUpperCase()}`;

/** The saved code an entered (normalised) text refers to; null when it is an ordinary code. */
export function savedCodeIdOf(code: string): Id<'SavedCode'> | null {
  const text = REFERENCE.exec(code)?.[1];
  const parsed = text === undefined ? null : parseId<'SavedCode'>(text.toLowerCase());
  return parsed !== null && parsed.ok ? parsed.value : null;
}
