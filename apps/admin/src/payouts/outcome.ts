const OUTCOMES = [
  'payout-unwound',
  'transfer-failed',
  'transfer-refused',
  'voided.hold',
  'voided.amount-changed',
  'voided.access',
  'voided.account-not-ready',
  'voided.second-factor',
  'voided.business-id-recheck',
  'voided.limit-changed',
  'voided.account-changed',
  'voided.approval-expired',
  'voided.split-stopped',
] as const;

/**
 * The message key (under `payouts.outcome`) of an outcome code this panel explains, or null. Keys
 * cannot hold a dot: `voided.hold` is `voided-hold`.
 */
export const outcomeKeyOf = (code: string) =>
  code === 'payments.transfer.insufficient-platform-balance'
    ? ('balance-too-low' as const)
    : ownKeyOf(code);

const ownKeyOf = (code: string) =>
  (OUTCOMES as readonly string[]).includes(code)
    ? (code.replace('.', '-') as 'payout-unwound')
    : null;
