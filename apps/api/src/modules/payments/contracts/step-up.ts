import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * The step-up actions payments owns (seller OTP policy): a seller's own rule decides whether each asks
 * for a fresh two-step code. The payout account always does: it is the platform floor, enforced in its own flow (a current code in the request).
 * Running a failed Stripe event again (accounting 1.5) is an admin's, always asked too.
 */
export const PAYMENTS_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  { key: 'payments.payout-account.change', defaultRequired: true, locked: true },
  {
    // The code is given for one change and one step (report it, or settle it one way).
    key: 'payments.payout-account-report.manage',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  {
    // The code is given for one seller's account.
    key: 'payments.connected-account.close',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  {
    // The code is given for one event and its last round.
    key: 'payments.stripe-event.rerun',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
];
