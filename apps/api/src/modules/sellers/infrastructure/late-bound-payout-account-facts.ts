import type { CallContext, Id } from '@mondapac/shared-kernel';
import type {
  PayoutAccountFacts,
  PayoutAccountFactsReader,
} from '../application/ports/payout-account-cases';

/**
 * The facts as `SellersModule` provides them. Sellers cannot import payments or ordering (both import
 * sellers), so `SellerPayoutAccountModule` binds the real reader at start. Until then a read throws, so
 * the job fails and changes nothing.
 */
export class LateBoundPayoutAccountFacts implements PayoutAccountFactsReader {
  #bound: PayoutAccountFactsReader | null = null;

  /** Binds the real reader once; a second bind is a wiring fault and throws. */
  bind(reader: PayoutAccountFactsReader): void {
    if (this.#bound !== null) throw new Error('LateBoundPayoutAccountFacts is already bound');
    this.#bound = reader;
  }

  factsOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<string, PayoutAccountFacts>> {
    if (this.#bound === null) {
      return Promise.reject(new Error('payout-account-facts: the reader is not bound'));
    }
    return this.#bound.factsOf(context, sellerIds);
  }
}
