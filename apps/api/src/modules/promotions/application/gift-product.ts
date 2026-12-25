import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { GiftOffer as CalculatedGift } from '../domain/calculation/gift-offers';
import type { FieldIssue, Owner, PromotionDraft } from '../domain/promotion';
import type { PromotionsDependencies } from './promotions-dependencies';

type CatalogueDependencies = Pick<PromotionsDependencies, 'sellerCatalogue'>;

/**
 * A gift is a product that its store sells now: the seller's own store, or the one a platform gift
 * names. Otherwise buyers would read about a gift they cannot have. `null`: catalog did not answer.
 */
export async function giftIssues(
  deps: CatalogueDependencies,
  context: CallContext,
  owner: Owner,
  draft: Pick<PromotionDraft, 'giftProductId' | 'sellerIds'>,
): Promise<readonly FieldIssue[] | null> {
  const { giftProductId } = draft;
  const sellerId = owner.kind === 'seller' ? owner.sellerId : draft.sellerIds[0];
  if (giftProductId === null || sellerId === undefined) return [];
  const sold = await deps.sellerCatalogue.sellsProducts(context, sellerId, [giftProductId]);
  if (sold === null) return null;
  return sold.has(giftProductId) ? [] : [{ path: 'giftProductId', code: 'not-sold' }];
}

/** The gifts whose store still sells the product; one that cannot be checked is left out. */
export async function giftsOnSale(
  deps: CatalogueDependencies,
  context: CallContext,
  offers: readonly CalculatedGift[],
): Promise<readonly CalculatedGift[]> {
  const kept: CalculatedGift[] = [];
  // One store after the other: a quote must not take many connections at once.
  for (const offer of offers) {
    const productId = offer.productId as Id<'Product'>;
    const sold =
      offer.state === 'given' ||
      (
        await deps.sellerCatalogue.sellsProducts(context, offer.sellerId as Id<'Seller'>, [
          productId,
        ])
      )?.has(productId) === true;
    if (sold) kept.push(offer);
  }
  return kept;
}
