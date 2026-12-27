import type { CallContext } from '@mondapac/shared-kernel';
import type { UnregisteredSellersTopic } from '../application/ports/buying-gate';

/**
 * The adviser topic `unregistered-sellers` as `SellersModule` provides it. Sellers cannot import tax
 * (tax imports sellers), so `SellerTaxTopicsModule` binds the real one at start. Until then a read
 * throws, which every caller of the port takes as "not open" or tries again.
 */
export class LateBoundUnregisteredSellersTopic implements UnregisteredSellersTopic {
  #bound: UnregisteredSellersTopic | null = null;

  /** Binds the real reader once; a second bind is a wiring fault and throws. */
  bind(topic: UnregisteredSellersTopic): void {
    if (this.#bound !== null) throw new Error('LateBoundUnregisteredSellersTopic is already bound');
    this.#bound = topic;
  }

  isOpen(context: CallContext): Promise<boolean> {
    if (this.#bound === null) {
      return Promise.reject(new Error('sellers.unregistered-topic: the reader is not bound'));
    }
    return this.#bound.isOpen(context);
  }
}
