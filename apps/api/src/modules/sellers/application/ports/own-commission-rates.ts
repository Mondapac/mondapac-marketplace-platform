import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

/**
 * The sellers with a commission rate of their own in force now, in basis points, as
 * commission-payouts answers it: at most 100 named sellers, or every one of the Market with `null`. It
 * asks its own permission (`denied`). Called outside a unit.
 */
export interface OwnCommissionRates {
  of(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[] | null,
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, number>, 'denied' | 'unavailable'>>;
}

export const OWN_COMMISSION_RATES = Symbol('OWN_COMMISSION_RATES');
