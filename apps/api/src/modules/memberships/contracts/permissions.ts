import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of memberships (membership M1; seller assistant design section 13: the
// plans and their entitlements are set "only by a senior admin with TOTP, versioned, audited").

/**
 * See the membership plans, what each gives, a seller's plan and the open overrides with their
 * reasons. Protected, like `settings.reviews.view`: the plans are a senior admin's page (design
 * section 13), so only the Platform Administrator holds it unless a senior custom role is given it
 * (the Viewer role is not; it is also at its 40-key cap, FE-20261206-role-seed-viewer-key-cap).
 */
export const MEMBERSHIPS_PLAN_VIEW = definePermission('memberships', {
  key: 'memberships.plan.view',
  scope: 'platform',
  protected: true,
});

/**
 * Change what a plan gives, put a seller on a plan, give a seller an override and end one early.
 * Protected: only the Platform Administrator holds it unless a senior custom role is given it,
 * with the admin second factor. Every change but ending an override also spends a fresh two-step
 * code (`memberships.plan.change`).
 */
export const MEMBERSHIPS_PLAN_MANAGE = definePermission('memberships', {
  key: 'memberships.plan.manage',
  scope: 'platform',
  protected: true,
});

/**
 * Prepare programs and plans in the plan builder (ADR-0063): add a program (off), add a plan and
 * save its draft. Nothing it does reaches a member, so it asks no two-step code; publishing a draft
 * and turning a program on need {@link MEMBERSHIPS_PLAN_MANAGE}. Protected like the page it is on.
 */
export const MEMBERSHIPS_PLAN_DRAFT = definePermission('memberships', {
  key: 'memberships.plan.draft',
  scope: 'platform',
  protected: true,
});

export const MEMBERSHIPS_PERMISSIONS = declarePermissions('memberships', [
  MEMBERSHIPS_PLAN_VIEW,
  MEMBERSHIPS_PLAN_MANAGE,
  MEMBERSHIPS_PLAN_DRAFT,
]);
