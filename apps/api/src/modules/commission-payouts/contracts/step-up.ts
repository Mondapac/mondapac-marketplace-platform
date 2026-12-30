import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * Scheduling a change of the Market's commission, and cancelling one (ADR-0077). Each binds a subject: the
 * setting, the new value, its start and the version it follows, or the change that is cancelled. The use
 * case, which alone knows it, checks and spends the code; `@RequiresStepUp` refuses such actions.
 */
export const MARKET_COMMISSION_SCHEDULE_STEP_UP = 'commission-payouts.market-commission.schedule';
export const MARKET_COMMISSION_CANCEL_STEP_UP = 'commission-payouts.market-commission.cancel';

/**
 * The step-up actions commission-payouts owns (package 6b, its review fix and package 8b). All
 * are admin actions: a platform admin presents a fresh two-step code
 * (`POST identity/admin/step-up/verify`) before changing a seller's commission rate or payout terms,
 * placing or releasing a payout hold, deciding who bears a lost chargeback, closing a difference of a
 * money check, or approving a payout. Guarded on the routes with `@RequiresStepUp`; the guard refuses
 * an acting-as session. Approving a payout binds a subject instead (the payout, the total and the
 * reason above the limit, accounting 0.4): a code given for one amount never opens another, and the
 * use case, which alone knows the subject, checks and spends it. A seller's payout terms and rate do
 * the same (ADR-0077): the seller, the setting, both values, the start and the version; closing a
 * difference binds that difference (accounting 1.4). The keys are those of the protected permissions.
 */
export const COMMISSION_PAYOUTS_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  {
    key: 'commission-payouts.commission-rate.edit',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  {
    key: 'commission-payouts.payout-terms.edit',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  {
    key: 'commission-payouts.payout-hold.place',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: 'commission-payouts.payout-hold.release',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: 'commission-payouts.dispute.attribute',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: 'commission-payouts.money-check.close',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  {
    key: 'commission-payouts.payout.approve',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  ...[MARKET_COMMISSION_SCHEDULE_STEP_UP, MARKET_COMMISSION_CANCEL_STEP_UP].map(
    (key): StepUpActionDeclaration => ({
      key,
      defaultRequired: true,
      locked: true,
      audience: 'admin',
      subjectBound: true,
    }),
  ),
];
