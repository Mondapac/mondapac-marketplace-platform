import type { CallContext, Id } from '@mondapac/shared-kernel';
import { MAX_FACADE_BATCH, type CatalogFacade } from '../../catalog';
import { MAX_HAND_PICKED_LISTS, type StorefrontFacade } from '../../storefront';
import type { Known } from '../application/ports/customer-facts';
import type { CatalogGroups, GoodsGroups } from '../application/ports/goods-groups';

const UNKNOWN = { known: false } as const;

/**
 * {@link GoodsGroups} over `catalog`'s and `storefront`'s facades. A refusal or a fault is unknown:
 * the promotions that need the answer do not apply.
 */
export class FacadeGoodsGroups implements GoodsGroups {
  constructor(
    private readonly catalog: Pick<CatalogFacade, 'productGroups'>,
    private readonly storefront: Pick<StorefrontFacade, 'handPickedProducts'>,
  ) {}

  async catalogGroups(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<Known<ReadonlyMap<string, CatalogGroups>>> {
    const groups = new Map<string, CatalogGroups>();
    try {
      for (let i = 0; i < productIds.length; i += MAX_FACADE_BATCH) {
        const answer = await this.catalog.productGroups(
          context,
          productIds.slice(i, i + MAX_FACADE_BATCH),
        );
        if (!answer.ok) return UNKNOWN;
        for (const [productId, found] of answer.value) groups.set(productId, found);
      }
    } catch {
      return UNKNOWN;
    }
    return { known: true, value: groups };
  }

  async collections(
    context: CallContext,
    collectionIds: readonly Id<'StorefrontShowcase'>[],
  ): Promise<Known<ReadonlyMap<string, readonly string[]>>> {
    const lists = new Map<string, readonly string[]>();
    try {
      for (let i = 0; i < collectionIds.length; i += MAX_HAND_PICKED_LISTS) {
        const answer = await this.storefront.handPickedProducts(
          context,
          collectionIds.slice(i, i + MAX_HAND_PICKED_LISTS),
        );
        if (!answer.ok) return UNKNOWN;
        for (const [id, products] of answer.value) lists.set(id, products);
      }
    } catch {
      return UNKNOWN;
    }
    return { known: true, value: lists };
  }
}
