import type { Result } from '@mondapac/shared-kernel';
import type { ConnectFailure } from './connect-gateway';

/**
 * Stripe's fingerprints of the bank accounts and cards a connected account is paid into: the same
 * number has the same fingerprint on every account of the platform. For a comparison in memory
 * only: never stored, logged or returned by a use case.
 */
export interface PayoutAccountFingerprints {
  /** Null when Stripe shows no account, one without a fingerprint, or not all of them. */
  fingerprintsOf(accountRef: string): Promise<Result<readonly string[] | null, ConnectFailure>>;
}

export const PAYOUT_ACCOUNT_FINGERPRINTS = Symbol('PAYOUT_ACCOUNT_FINGERPRINTS');
