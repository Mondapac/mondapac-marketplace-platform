import type { CallContext } from '@mondapac/shared-kernel';
import type { PopupOffers, PopupOffersRegistry } from '../application/ports/popup-offers';
import type { PopupOfferRef } from '../domain/popups';

/** {@link PopupOffersRegistry}: with no source registered a read is `unavailable` (the popup hides). */
export class OffersRegistry implements PopupOffersRegistry {
  #source: PopupOffers | null = null;

  get bound(): boolean {
    return this.#source !== null;
  }

  register(source: PopupOffers): void {
    this.#source = source;
  }

  describe(context: CallContext, ref: PopupOfferRef) {
    const source = this.#source;
    return source === null
      ? Promise.resolve({ status: 'unavailable' } as const)
      : source.describe(context, ref);
  }
}
