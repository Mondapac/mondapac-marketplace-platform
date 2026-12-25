import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * Planning a campaign whose budget is above the Market's threshold (Market config
 * `marketing.budgetStepUpMinor`) or has no limit, and raising the budget of a planned one above it.
 * The need depends on the amount, so no route is guarded by `@RequiresStepUp`: the use cases spend
 * the proof in their own unit (ADR-0018), as promotions' platform funding does.
 */
export const MARKETING_CAMPAIGN_BUDGET_STEP_UP = 'marketing.campaign-budget.approve';

/**
 * Scheduling the email of a campaign, and approving one that goes to many customers (PR 5.3). The
 * code opens one email at one version (`emailProofSubject`), so it never sends another one or a
 * text that changed since.
 */
export const MARKETING_CAMPAIGN_EMAIL_STEP_UP = 'marketing.campaign-email.send';

export const MARKETING_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  {
    key: MARKETING_CAMPAIGN_BUDGET_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: MARKETING_CAMPAIGN_EMAIL_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
];
