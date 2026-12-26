import type { CallContext } from '@mondapac/shared-kernel';
import type { BuyerPast } from '../application/ports/buyer-past';

/**
 * {@link BuyerPast} once `LoyaltyOrderEventsModule` binds customers' facade at start: `LoyaltyModule` is
 * a leaf. Until then the buyer has ordered: nobody is promised the points of a first order by mistake.
 */
export class LateBoundBuyerPast implements BuyerPast {
  #bound: BuyerPast | null = null;

  bind(past: BuyerPast): void {
    this.#bound = past;
  }

  hasOrdered(context: CallContext): Promise<boolean> {
    return this.#bound?.hasOrdered(context) ?? Promise.resolve(true);
  }
}
