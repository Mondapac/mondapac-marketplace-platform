import type { CallContext } from '@mondapac/shared-kernel';
import type { BuyerPast } from '../application/ports/buyer-past';

/**
 * {@link BuyerPast} once `LoyaltyOrderEventsModule` binds the facades at start: `LoyaltyModule` is a
 * leaf. Until then both are true: nobody is promised by mistake what is given once.
 */
export class LateBoundBuyerPast implements BuyerPast {
  #bound: BuyerPast | null = null;

  bind(past: BuyerPast): void {
    this.#bound = past;
  }

  hasOrdered(context: CallContext): Promise<boolean> {
    return this.#bound?.hasOrdered(context) ?? Promise.resolve(true);
  }

  hasReturned(context: CallContext): Promise<boolean> {
    return this.#bound?.hasReturned(context) ?? Promise.resolve(true);
  }
}
