import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * Changing what a plan gives, putting a seller on a plan and giving a seller an override (seller
 * assistant design section 13: senior admin and TOTP): an in-place fresh two-step code of the
 * admin, spent in the change's own unit. Ending an override early takes access away and needs none.
 */
export const MEMBERSHIPS_CHANGE_STEP_UP = 'memberships.plan.change';

/** The step-up actions memberships owns: an admin action, always required, locked. */
export const MEMBERSHIPS_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  { key: MEMBERSHIPS_CHANGE_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
];
