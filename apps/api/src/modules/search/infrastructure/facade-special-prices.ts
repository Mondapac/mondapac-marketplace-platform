import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { PricingFacade } from '../../pricing';
import type { PricedNow, SpecialPrices, UnitSpecial } from '../application/ports/special-prices';

/** Pricing's batch limit of `effectivePrices`. */
export const PRICE_PART = 200;

/** {@link SpecialPrices} over pricing's facade, in parts of {@link PRICE_PART}; any failure is null. */
export class FacadeSpecialPrices implements SpecialPrices {
  constructor(private readonly pricing: PricingFacade) {}

  async specials(
    context: CallContext,
    keys: readonly { readonly offerId: Id<'Offer'>; readonly variantId: Id<'Variant'> }[],
  ) {
    const specials = new Map<string, UnitSpecial>();
    const priced = new Map<string, PricedNow>();
    try {
      for (let start = 0; start < keys.length; start += PRICE_PART) {
        const result = await this.pricing.effectivePrices(
          context,
          keys.slice(start, start + PRICE_PART),
        );
        if (!result.ok) return null;
        for (const [key, found] of result.value) {
          priced.set(key, { price: found.price, taxInclusive: found.taxInclusive });
          if (found.basis !== 'special' || found.specialEndsAt === null) continue;
          specials.set(key, {
            price: found.price,
            taxInclusive: found.taxInclusive,
            endsAt: found.specialEndsAt,
            regularPrice: found.regularPrice,
          });
        }
      }
      return { specials, priced };
    } catch {
      return null;
    }
  }
}
