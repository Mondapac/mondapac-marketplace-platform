import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

export type OwnRatesFailure =
  AccessDenied | { readonly code: 'commission-payouts.rate-unavailable' };

/**
 * Which sellers have a commission rate of their own in force now, and that rate in basis points
 * (ADR-0077), for the admin's Sellers list: at most 100 named sellers, or every one of the Market with
 * `null`. A seller on the general rate is not in the answer. Needs
 * `commission-payouts.settlement.view`. Not exposed over HTTP, never called inside a unit, and it
 * never rejects.
 */
export interface CommissionPayoutsOwnRatesFacade {
  ownRates(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[] | null,
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, number>, OwnRatesFailure>>;
}

export const COMMISSION_PAYOUTS_OWN_RATES_FACADE = Symbol('COMMISSION_PAYOUTS_OWN_RATES_FACADE');
