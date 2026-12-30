import type { ApiFailure } from '../api/client.ts';

/** The screens a refusal is shown on; a few codes read differently on each. */
export type WalletContext =
  'settings' | 'issue' | 'decide' | 'settle' | 'settle-decide' | 'take-back' | 'take-back-decide';

const COMMON: Readonly<Record<string, string>> = {
  'wallet.cannot-turn-off-with-history': 'cannot-turn-off-with-history',
  'wallet.busy': 'busy',
  'wallet.disabled': 'disabled',
  'wallet.paused': 'paused',
  'wallet.frozen': 'frozen',
  'wallet.cap-exceeded': 'cap-exceeded',
  'wallet.account-not-active': 'account-not-active',
  'wallet.customer-not-found': 'customer-not-found',
  'wallet.approver-is-requester': 'approver-is-requester',
  'wallet.credit-request-decided': 'request-decided',
  'wallet.credit-request-expired': 'request-expired',
  'wallet.credit-request-not-found': 'request-not-found',
  'wallet.balance-changed': 'balance-changed',
  'wallet.credit-held': 'credit-held',
  'wallet.settlement-pending': 'settlement-pending',
  'wallet.payment-reference-used': 'payment-reference-used',
  'wallet.settlement-not-found': 'settlement-not-found',
  'wallet.settlement-decided': 'settlement-decided',
  'wallet.settlement-expired': 'settlement-expired',
  'idempotency.key-reused': 'key-reused',
  'validation.failed': 'validation',
  'access.denied': 'denied',
  'request.csrf': 'session',
};

/** The message key (under `wallet.error`) for a failed wallet call. Unknown codes read as unknown. */
export function walletProblemOf(failure: ApiFailure, context: WalletContext): string {
  const named = COMMON[failure.code];
  if (named !== undefined) {
    if (named === 'denied' || named === 'validation') return `${named}-${context}`;
    if (context === 'decide' && ['paused', 'frozen', 'disabled'].includes(named)) {
      return 'not-active';
    }
    if (context === 'decide' && named === 'cap-exceeded') return 'cap-exceeded-decide';
    if ((context === 'settle' || context === 'settle-decide') && named === 'account-not-active') {
      return `${named}-settle`;
    }
    if (context === 'settle' && named === 'customer-not-found') return `${named}-settle`;
    if (
      context === 'settle-decide' &&
      ['balance-changed', 'approver-is-requester', 'customer-not-found'].includes(named)
    ) {
      return `${named}-settle-decide`;
    }
    if (
      (context === 'take-back' || context === 'take-back-decide') &&
      ['balance-changed', 'account-not-active'].includes(named)
    ) {
      return named === 'account-not-active' ? `${named}-take-back` : `${named}-${context}`;
    }
    if (context === 'take-back-decide' && named === 'approver-is-requester') {
      return `${named}-settle-decide`;
    }
    return named;
  }
  if (
    failure.code === 'wallet.unavailable' ||
    failure.code === 'access.unavailable' ||
    failure.status === 503 ||
    failure.status === 0
  ) {
    return context === 'settings' ? 'save-failed' : `unavailable-${context}`;
  }
  return 'unknown';
}

/**
 * True only for a refusal that proves the request was not applied: a 4xx with a code the API
 * names. Status 0, any 5xx and any unknown code may hide a request that was applied, so the
 * idempotency key stays for the retry.
 */
export function isDefiniteRefusal(failure: ApiFailure): boolean {
  if (failure.status < 400 || failure.status >= 500) return false;
  return (
    failure.code in COMMON ||
    failure.code === 'request.throttled' ||
    failure.code.startsWith('second-factor.')
  );
}

/** The field a `validation.failed` path points at (last segment of the path), or null. */
export function failedFields(failure: ApiFailure): readonly string[] {
  return (failure.details?.fields ?? []).map((field) => field.path.split('.').pop() ?? field.path);
}
