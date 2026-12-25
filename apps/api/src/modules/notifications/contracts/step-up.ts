import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * Switching an automatic email on (marketing plan PR 5.4): it starts mail to customers. The code
 * opens one message at one version of its switch (`automaticMailProofSubject`). Switching it off
 * needs none, so that it can be stopped at once.
 */
export const NOTIFICATIONS_AUTOMATIC_MAIL_STEP_UP = 'notifications.automatic-mail.switch-on';

export const NOTIFICATIONS_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  {
    key: NOTIFICATIONS_AUTOMATIC_MAIL_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
];
