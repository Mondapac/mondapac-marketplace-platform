import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { CommissionPayoutsFailure } from './commission-payouts.facade';

/**
 * The Market's general commission rate in force now, in basis points (ADR-0077), for an admin's
 * screen in another module: tax's "Try an amount" and the cost checks of promotions and marketing.
 * The calling use case declares its own permission; every actor but an admin is refused. Not exposed
 * over HTTP, and never called inside a unit. A failed read is `rate-unavailable`; it never rejects.
 */
export interface CommissionPayoutsGeneralRateFacade {
  generalRateBps(context: CallContext): Promise<Result<number, CommissionPayoutsFailure>>;
}

export const COMMISSION_PAYOUTS_GENERAL_RATE_FACADE = Symbol(
  'COMMISSION_PAYOUTS_GENERAL_RATE_FACADE',
);
