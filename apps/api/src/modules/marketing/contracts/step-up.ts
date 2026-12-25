import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * Planning a campaign whose budget is above the Market's threshold (Market config
 * `marketing.budgetStepUpMinor`) or has no limit, and raising the budget of a planned one above it.
 * The need depends on the amount, so no route is guarded by `@RequiresStepUp`: the use cases spend
 * the proof in their own unit (ADR-0018), as promotions' platform funding does.
 */
export const MARKETING_CAMPAIGN_BUDGET_STEP_UP = 'marketing.campaign-budget.approve';

/**
 * Publishing new terms of the shop referral program: always (R15). The use case spends the proof in
 * the unit that writes the version, as the campaign budget does.
 */
export const MARKETING_SELLER_REFERRAL_TERMS_STEP_UP = 'marketing.seller-referral-terms.publish';

/**
 * Approving a shop referral that is held (PR 3.6): it opens a reward the check would not. The use
 * case spends the proof in the unit that writes the decision.
 */
export const MARKETING_SELLER_REFERRAL_APPROVE_STEP_UP = 'marketing.seller-referral.approve';

export const MARKETING_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  {
    key: MARKETING_CAMPAIGN_BUDGET_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: MARKETING_SELLER_REFERRAL_TERMS_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: MARKETING_SELLER_REFERRAL_APPROVE_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
];
