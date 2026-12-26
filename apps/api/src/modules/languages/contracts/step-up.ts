import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * Publishing a buyer language of the Market (`POST languages/admin/languages/:language/publish`;
 * ADR-0057 decision 7): an in-place fresh two-step code of the admin, spent in the publish's own
 * unit. Turning a language off needs none (owner decision Q3, 5 Dec 2026).
 */
export const LANGUAGES_PUBLISH_STEP_UP = 'languages.language.publish';

/**
 * Approving the translation of a protected text of a mail (email texts plan PR 1.3): a security mail, a
 * sentence that nobody may edit, or one that names a code, a password or payment details. The code opens exactly
 * the texts of one approval, at their versions; the refusal names them (`details.subject`).
 */
export const LANGUAGES_MAIL_APPROVE_STEP_UP = 'languages.mail-translation.approve';

/** The step-up actions languages owns: admin actions, always required, locked. */
export const LANGUAGES_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  { key: LANGUAGES_PUBLISH_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  {
    key: LANGUAGES_MAIL_APPROVE_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
];
