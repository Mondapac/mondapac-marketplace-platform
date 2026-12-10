import type { PhotoStudioEntitlement } from './entitlements';

// The seller plan registry of membership M1 (membership plan section 9 row M1; seller assistant
// design section 13). The plans are code: their names and order are the same in every Market. What
// each plan gives is per Market configuration (`memberships.plan_entitlements`), set by a senior
// admin on Settings › Membership plans. A seller with no plan row is on the default plan. Prices and
// billing come with M3 (seller plans with payments), not here.

export interface SellerPlan {
  /** Stored in `plan_code`; never renamed once a row uses it. */
  readonly code: string;
  /** The English name the admin and seller panels show. */
  readonly name: string;
  /** The plan of a seller with no plan row; exactly one plan is the default. */
  readonly isDefault: boolean;
}

export const SELLER_PLANS = [
  { code: 'starter', name: 'Starter', isDefault: true },
  { code: 'pro', name: 'Pro', isDefault: false },
  { code: 'business', name: 'Business', isDefault: false },
] as const satisfies readonly SellerPlan[];

export type SellerPlanCode = (typeof SELLER_PLANS)[number]['code'];

export const SELLER_PLAN_CODES = [
  'starter',
  'pro',
  'business',
] as const satisfies readonly SellerPlanCode[];

export const DEFAULT_SELLER_PLAN: SellerPlanCode = SELLER_PLANS.find(
  (plan) => plan.isDefault,
)!.code;

/** The registry plan of a code, or null for anything else. */
export function sellerPlan(code: unknown): (typeof SELLER_PLANS)[number] | null {
  return SELLER_PLANS.find((plan) => plan.code === code) ?? null;
}

/**
 * What a plan gives for `catalog.photo-studio` while the Market has no row for it (owner decision
 * Q10 of 9 Dec 2026): Starter manual 30, Pro automatic 300, Business automatic 1,500 photos a
 * month. A senior admin changes them on Settings › Membership plans; the first change writes the
 * row, and the row wins from then on. `assistant.seller` has no default: no row is off.
 */
export const PHOTO_STUDIO_PLAN_DEFAULTS = Object.freeze({
  starter: Object.freeze({
    cutoutMode: 'manual',
    cutoutsPerMonth: 30,
    whenLimitReached: 'no-cutout',
  }),
  pro: Object.freeze({
    cutoutMode: 'automatic',
    cutoutsPerMonth: 300,
    whenLimitReached: 'no-cutout',
  }),
  business: Object.freeze({
    cutoutMode: 'automatic',
    cutoutsPerMonth: 1_500,
    whenLimitReached: 'no-cutout',
  }),
} as const satisfies Record<SellerPlanCode, PhotoStudioEntitlement>);
