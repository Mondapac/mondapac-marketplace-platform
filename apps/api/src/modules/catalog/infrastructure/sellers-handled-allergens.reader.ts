import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { SellersFacade } from '../../sellers';
import type { HandledAllergensReader } from '../application/ports/diet-facts';

/** The sellers' facade can answer at most this many ids per call. */
const MAX_SELLERS = 100;

/**
 * {@link HandledAllergensReader} on `SellersFacade.handledAllergensOf` (decision P2). Fail closed:
 * a refusal, an error or a throw is `unavailable`, never "nothing handled".
 */
export class SellersHandledAllergensReader implements HandledAllergensReader {
  constructor(private readonly sellers: SellersFacade) {}

  async of(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, readonly string[]> | 'unavailable'> {
    const requested = [...new Set(sellerIds)];
    const result = new Map<Id<'Seller'>, readonly string[]>();
    try {
      for (let start = 0; start < requested.length; start += MAX_SELLERS) {
        const answer = await this.sellers.handledAllergensOf(
          context,
          requested.slice(start, start + MAX_SELLERS),
        );
        if (!answer.ok) return 'unavailable';
        for (const [sellerId, codes] of answer.value) result.set(sellerId, codes);
      }
    } catch {
      return 'unavailable';
    }
    return result;
  }
}
