import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * Publishing a buyer language of the Market (`POST languages/admin/languages/:language/publish`;
 * ADR-0057 decision 7): an in-place fresh two-step code of the admin, spent in the publish's own
 * unit. Turning a language off needs none (owner decision Q3, 5 Dec 2026).
 */
export const LANGUAGES_PUBLISH_STEP_UP = 'languages.language.publish';

/** The step-up actions languages owns: an admin action, always required, locked. */
export const LANGUAGES_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  { key: LANGUAGES_PUBLISH_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
];
