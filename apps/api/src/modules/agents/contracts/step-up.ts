import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * Issuing a join code (ADR-0045 decision 3: "with step-up"): an in-place fresh two-step code of
 * the admin, spent in the unit that stores the code. Revoking a code takes access away and needs
 * none.
 */
export const AGENTS_JOIN_CODE_ISSUE_STEP_UP = 'agents.join-code.issue';

/** The step-up actions agents owns: an admin action, always required, locked. */
export const AGENTS_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  { key: AGENTS_JOIN_CODE_ISSUE_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
];
