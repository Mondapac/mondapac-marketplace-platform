import { err } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { OwnCommissionRates } from '../application/ports/own-commission-rates';

/**
 * The own commission rates as `SellersModule` provides them. Sellers cannot import commission-payouts
 * (it imports sellers), so `SellerOwnRatesModule` binds the real ones at start; until then the
 * answer is `unavailable`.
 */
export class LateBoundOwnCommissionRates implements OwnCommissionRates {
  #bound: OwnCommissionRates | null = null;

  /** Binds the real reader once; a second bind is a wiring fault and throws. */
  bind(rates: OwnCommissionRates): void {
    if (this.#bound !== null) throw new Error('LateBoundOwnCommissionRates is already bound');
    this.#bound = rates;
  }

  of(context: CallContext, sellerIds: readonly Id<'Seller'>[] | null) {
    return this.#bound === null
      ? Promise.resolve(err('unavailable' as const))
      : this.#bound.of(context, sellerIds);
  }
}
