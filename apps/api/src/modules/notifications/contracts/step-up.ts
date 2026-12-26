import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * Switching an automatic email on (marketing plan PR 5.4): it starts mail to customers. The code
 * opens one message at one version of its switch (`automaticMailProofSubject`). Switching it off
 * needs none, so that it can be stopped at once.
 */
export const NOTIFICATIONS_AUTOMATIC_MAIL_STEP_UP = 'notifications.automatic-mail.switch-on';

/**
 * Publishing the text of an email (email texts plan PR 1.1). The code opens one draft of one email, at
 * one version, with exactly these words (`mailTextProofSubject`).
 */
export const NOTIFICATIONS_MAIL_TEXT_PUBLISH_STEP_UP = 'notifications.mail-text.publish';

/** Every email back on its default at once: an action of its own, so no other code opens it. */
export const NOTIFICATIONS_MAIL_TEXT_RETURN_STEP_UP = 'notifications.mail-text.return-all';

export const NOTIFICATIONS_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  {
    key: NOTIFICATIONS_AUTOMATIC_MAIL_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  {
    key: NOTIFICATIONS_MAIL_TEXT_PUBLISH_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  {
    key: NOTIFICATIONS_MAIL_TEXT_RETURN_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
];
