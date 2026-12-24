import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CatalogFacade } from '../../catalog';
import type { ProductNames } from '../application/ports/product-names';

/** The most products one `publishedProductCards` call takes. */
const BATCH = 200;

/** {@link ProductNames} on `catalog`'s published product cards; a refusal or a fault is not a name. */
export class FacadeProductNames implements ProductNames {
  constructor(private readonly catalog: CatalogFacade) {}

  async productNames(context: CallContext, productIds: readonly Id<'Product'>[]) {
    const names = new Map<Id<'Product'>, string>();
    try {
      for (let at = 0; at < productIds.length; at += BATCH) {
        const cards = await this.catalog.publishedProductCards(
          context,
          productIds.slice(at, at + BATCH),
        );
        if (!cards.ok) return 'unavailable' as const;
        for (const [id, card] of cards.value) names.set(id, card.name);
      }
    } catch {
      return 'unavailable' as const;
    }
    return names;
  }
}
