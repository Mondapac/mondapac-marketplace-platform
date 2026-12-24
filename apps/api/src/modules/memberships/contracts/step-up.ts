import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * Changing what a plan gives, putting a seller on a plan and giving a seller an override (seller
 * assistant design section 13: senior admin and TOTP): an in-place fresh two-step code of the
 * admin, spent in the change's own unit. Ending an override early takes access away and needs none.
 */
export const MEMBERSHIPS_CHANGE_STEP_UP = 'memberships.plan.change';

/**
 * Giving buyers a plan, one or several, undoing a bulk move and resuming a paused buyer. Pausing
 * takes access away and needs none.
 */
export const MEMBERSHIPS_MEMBER_GRANT_STEP_UP = 'memberships.member.grant';

/** Taking the Members list out as a file. */
export const MEMBERSHIPS_MEMBER_EXPORT_STEP_UP = 'memberships.member.export';

/** The step-up actions memberships owns: admin actions, always required, locked. */
export const MEMBERSHIPS_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  { key: MEMBERSHIPS_CHANGE_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  { key: MEMBERSHIPS_MEMBER_GRANT_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  {
    key: MEMBERSHIPS_MEMBER_EXPORT_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
];
