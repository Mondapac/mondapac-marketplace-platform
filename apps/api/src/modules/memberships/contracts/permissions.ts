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

/**
 * See who is on a plan of the Market's programs, buyers and sellers, with what they bought lately and
 * the reasons of the plans admins gave. Protected; not given to the Viewer role, which is at its cap.
 * The names come from identity and sellers by their own keys.
 */
export const MEMBERSHIPS_MEMBER_VIEW = definePermission('memberships', {
  key: 'memberships.member.view',
  scope: 'platform',
  protected: true,
});

/**
 * Give a buyer a plan until a date, move several buyers and undo that, and pause or resume a buyer.
 * Protected. Giving a plan spends a fresh two-step code (`memberships.member.grant`) and is limited
 * per admin and day; more goes to a second admin in System requests. A seller's plan is not given
 * with it: that is {@link MEMBERSHIPS_PLAN_MANAGE}.
 */
export const MEMBERSHIPS_MEMBER_GRANT = definePermission('memberships', {
  key: 'memberships.member.grant',
  scope: 'platform',
  protected: true,
});

/** Take the Members list out as a file. Protected; spends a fresh two-step code. */
export const MEMBERSHIPS_MEMBER_EXPORT = definePermission('memberships', {
  key: 'memberships.member.export',
  scope: 'platform',
  protected: true,
});

/** Share a saved filter of the Members list with every admin of the Market. Also needs the view key. */
export const MEMBERSHIPS_SAVED_FILTER_SHARE = definePermission('memberships', {
  key: 'memberships.saved-filter.share',
  scope: 'platform',
  protected: true,
});

export const MEMBERSHIPS_PERMISSIONS = declarePermissions('memberships', [
  MEMBERSHIPS_PLAN_VIEW,
  MEMBERSHIPS_PLAN_MANAGE,
  MEMBERSHIPS_PLAN_DRAFT,
  MEMBERSHIPS_MEMBER_VIEW,
  MEMBERSHIPS_MEMBER_GRANT,
  MEMBERSHIPS_MEMBER_EXPORT,
  MEMBERSHIPS_SAVED_FILTER_SHARE,
]);
