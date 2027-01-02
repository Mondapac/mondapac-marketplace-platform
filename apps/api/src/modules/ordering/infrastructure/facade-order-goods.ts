import type { CallContext, Id } from '@mondapac/shared-kernel';
import { MAX_FACADE_BATCH, type CatalogFacade, type OfferShippingSafety } from '../../catalog';
import type { DeliveryGoods } from '../../shipping';
import type { GoodsLine, OrderGoods } from '../application/ports/order-goods';

/**
 * {@link OrderGoods} over catalog's `offerShippingSafety`, in batches of the facade's limit; any
 * refusal is thrown, and so is an Offer the catalog does not answer for: its goods are unknown, not
 * safe.
 */
export class FacadeOrderGoods implements OrderGoods {
  constructor(private readonly catalog: Pick<CatalogFacade, 'offerShippingSafety'>) {}

  async goodsOf(
    context: CallContext,
    lines: readonly GoodsLine[],
  ): Promise<readonly DeliveryGoods[]> {
    const offerIds = [...new Set(lines.map((line) => line.offerId))];
    const facts = new Map<Id<'Offer'>, OfferShippingSafety>();
    for (let start = 0; start < offerIds.length; start += MAX_FACADE_BATCH) {
      const batch = offerIds.slice(start, start + MAX_FACADE_BATCH);
      const answer = await this.catalog.offerShippingSafety(context, batch);
      if (!answer.ok) throw new Error(`catalog.offerShippingSafety: ${answer.error.code}`);
      for (const [offerId, fact] of answer.value) facts.set(offerId, fact);
    }
    return lines.map((line) => {
      const fact = facts.get(line.offerId);
      if (fact === undefined) throw new Error('catalog.offerShippingSafety: an Offer is missing');
      const size = fact.variants.get(line.variantId);
      return {
        quantity: line.quantity,
        weightGrams: size?.weightGrams ?? null,
        sizeMm: size?.sizeMm ?? null,
        temperature: fact.storageTemperature,
        dangerousGoods: fact.dangerousGoods,
      };
    });
  }
}
