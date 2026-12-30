import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * The step-up actions promotions owns. `promotions.platform-funding.approve`: a platform admin presents a fresh
 * two-step code (`POST identity/admin/step-up/verify`) before committing platform money above the
 * Market's threshold (a new budget or a larger one; Market config
 * `promotions.platformBudgetStepUpMinor`), before flagging a special campaign (the commission cap
 * does not apply to it), and before raising the first-order monthly budget above the threshold.
 * Turning promotions back on while free delivery is on takes this code too.
 * The need depends on the amount, so no route is guarded by `@RequiresStepUp`: the use cases spend
 * the proof in their own unit (ADR-0018), as wallet's `setStatus` does.
 */
export const PROMOTIONS_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  {
    key: 'promotions.platform-funding.approve',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: 'promotions.coupon.approve',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  {
    key: 'promotions.free-delivery.change',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  // One code opens one refused referral again.
  {
    key: 'promotions.referral.reopen',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  // One code is for one change of one limit: the limit, the amount and what it follows, or the id.
  ...['change', 'approve', 'cancel'].map((verb) => ({
    key: `promotions.promotion-limit.${verb}`,
    defaultRequired: true,
    locked: true,
    audience: 'admin' as const,
    subjectBound: true as const,
  })),
];

export const PROMOTIONS_LIMIT_STEP_UPS = {
  change: 'promotions.promotion-limit.change',
  approve: 'promotions.promotion-limit.approve',
  cancel: 'promotions.promotion-limit.cancel',
} as const;

/** Opening a refused referral again; the subject is the referral's id. */
export const PROMOTIONS_REFERRAL_REOPEN_STEP_UP = 'promotions.referral.reopen';

export const PROMOTIONS_PLATFORM_FUNDING_STEP_UP = 'promotions.platform-funding.approve';

/**
 * A second admin approves a gift, an apology coupon or a promotion above a limit. The code covers that one request
 * and what it costs, and the refusal names the subject (`details.subject`), so a code given for one
 * coupon, or for a promotion, approves no other.
 */
export const PROMOTIONS_COUPON_APPROVE_STEP_UP = 'promotions.coupon.approve';

/**
 * Turning free delivery on, or any change that gives it from a smaller order. The code covers one
 * version of the settings only ({@link freeDeliverySubject}), so a code given for a coupon or for
 * settings somebody else has changed since does not change them.
 */
export const PROMOTIONS_FREE_DELIVERY_STEP_UP = 'promotions.free-delivery.change';
export const freeDeliverySubject = (version: number): string => `free-delivery-${version}`;
