import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { LaterOrderMethodsReader } from '../application/ports/later-order-methods';

/**
 * {@link LaterOrderMethodsReader} as `SellersModule` provides it: shipping imports sellers, so
 * `SellerStoreStatusModule` binds the real reader at start. Until then nothing is known (null).
 */
export class LateBoundLaterOrderMethods implements LaterOrderMethodsReader {
  #bound: LaterOrderMethodsReader | null = null;

  /** Binds the real reader once; a second bind is a wiring fault and throws. */
  bind(reader: LaterOrderMethodsReader): void {
    if (this.#bound !== null) throw new Error('LateBoundLaterOrderMethods is already bound');
    this.#bound = reader;
  }

  of(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): ReturnType<LaterOrderMethodsReader['of']> {
    return this.#bound === null ? Promise.resolve(null) : this.#bound.of(context, sellerIds);
  }
}
