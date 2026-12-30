import type { StepUpActionDeclaration } from '../../../platform/authz';

/** Asking for another number of the wallet: bound to the setting, the amount and what it follows. */
export const WALLET_LIMIT_CHANGE_STEP_UP = 'wallet.limit.change';
/** Approving another admin's change of a number: bound to that change. */
export const WALLET_LIMIT_APPROVE_STEP_UP = 'wallet.limit.approve';
/** Cancelling a change of a number before its start: bound to that change. */
export const WALLET_LIMIT_CANCEL_STEP_UP = 'wallet.limit.cancel';

/**
 * The step-up actions wallet owns (issue #491; package 2a). All but `wallet.credit.spend` are admin actions. `wallet.settings.change`: a
 * platform admin presents a fresh two-step code (`POST identity/admin/step-up/verify`) before
 * moving the Market's wallet switch. Guarded on `PUT /wallet/admin/settings` with
 * `@RequiresStepUp` and checked again in `setStatus` before the change (ADR-0018).
 * `wallet.credit.spend` is the buyer's (marketing 3.1e): identity proves it with an emailed code and
 * answers it through `IdentityFacade.creditSpendCheck`. `wallet.credit.settle` and the three `wallet.limit.*` actions open exactly
 * one settlement, decision or change (`subjectBound`) and are spent in its unit, so no route carries `@RequiresStepUp` for them.
 */
export const WALLET_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  { key: 'wallet.credit.approve', defaultRequired: true, locked: true, audience: 'admin' },
  { key: 'wallet.credit.issue', defaultRequired: true, locked: true, audience: 'admin' },
  {
    key: 'wallet.credit.settle',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  { key: 'wallet.credit.spend', defaultRequired: true, locked: true, audience: 'customer' },
  { key: 'wallet.settings.change', defaultRequired: true, locked: true, audience: 'admin' },
  ...[WALLET_LIMIT_CHANGE_STEP_UP, WALLET_LIMIT_APPROVE_STEP_UP, WALLET_LIMIT_CANCEL_STEP_UP].map(
    (key) =>
      ({
        key,
        defaultRequired: true,
        locked: true,
        audience: 'admin',
        subjectBound: true,
      }) as const,
  ),
];

export const WALLET_SETTINGS_CHANGE_STEP_UP = 'wallet.settings.change';

/**
 * Issuing store credit (package 2a): guarded on `POST /wallet/admin/credits` and spent in
 * `IssueAdminCredit` in the unit that grants the credit or files the request.
 */
export const WALLET_CREDIT_ISSUE_STEP_UP = 'wallet.credit.issue';

/**
 * Deciding another admin's credit request (package 2a): guarded on the approve and reject routes
 * and spent in `ApproveAdminCredit` and `RejectAdminCredit` in the unit that decides it.
 */
export const WALLET_CREDIT_APPROVE_STEP_UP = 'wallet.credit.approve';

/**
 * Settling a customer's credit before their account is deleted, and a second admin's decision on it.
 * Spent in `SettleCredit` for the customer and everything the admin entered, in `ApproveSettlement`
 * for `approve:<id>` and in `RejectSettlement` for `reject:<id>`; the refusal names the subject.
 * `TakeBackCredit` spends one for `take-back:<credit>:<everything entered>`.
 */
export const WALLET_CREDIT_SETTLE_STEP_UP = 'wallet.credit.settle';
