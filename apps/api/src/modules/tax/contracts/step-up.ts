import type { StepUpActionDeclaration } from '../../../platform/authz';

/** Scheduling a rate version, a start "now" included. */
export const TAX_RATE_VERSION_SCHEDULE_STEP_UP = 'tax.rate-version.schedule';
/** Cancelling a scheduled rate version before its start. */
export const TAX_RATE_VERSION_CANCEL_STEP_UP = 'tax.rate-version.cancel';
/** Recording an answer of the tax adviser. */
export const TAX_ADVISER_ANSWER_RECORD_STEP_UP = 'tax.adviser-answer.record';
/** Withdrawing a recorded answer. */
export const TAX_ADVISER_ANSWER_WITHDRAW_STEP_UP = 'tax.adviser-answer.withdraw';
/** Recording a period of Mondapac's own registration, a correction included. */
export const TAX_OWN_REGISTRATION_RECORD_STEP_UP = 'tax.own-registration.record';
/** Withdrawing the last recorded period. */
export const TAX_OWN_REGISTRATION_WITHDRAW_STEP_UP = 'tax.own-registration.withdraw';

/**
 * The step-up actions tax owns (ADR-0073 decision 10.1): admin actions, always required, locked. A code
 * opens one rate version, answer or period at one version of its row (`versionSubject`) and is spent in the unit of the
 * change, so no route carries `@RequiresStepUp`.
 */
export const TAX_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  TAX_RATE_VERSION_SCHEDULE_STEP_UP,
  TAX_RATE_VERSION_CANCEL_STEP_UP,
  TAX_ADVISER_ANSWER_RECORD_STEP_UP,
  TAX_ADVISER_ANSWER_WITHDRAW_STEP_UP,
  TAX_OWN_REGISTRATION_RECORD_STEP_UP,
  TAX_OWN_REGISTRATION_WITHDRAW_STEP_UP,
].map((key) => ({
  key,
  defaultRequired: true,
  locked: true,
  audience: 'admin',
  subjectBound: true,
}));
