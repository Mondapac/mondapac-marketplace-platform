import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { Product } from '../../domain/product';
import type { OfferActor, OfferRepository } from '../ports/offer.repository';
import type { OfferSkuReleaser } from '../ports/offer-sell-unit.repository';
import type { OwnOfferFinder } from '../ports/own-offer-finder';
import { imageFileKeys, type ProductImageRepository } from '../ports/product-image.repository';
import type { ProductRepository } from '../ports/product.repository';
import type { WorkingCopyRemover } from '../ports/working-copy.repository';

export interface DiscardDraftDependencies {
  readonly products: ProductRepository;
  readonly offers: OfferRepository;
  readonly offerFinder: OwnOfferFinder;
  readonly workingCopies: WorkingCopyRemover;
  readonly sellUnits: OfferSkuReleaser;
  readonly images: ProductImageRepository;
  readonly outbox: OutboxWriter;
}

/**
 * Discards a seller's product that was never submitted (catalog design 4.1), in the open unit: the
 * product is `discarded` and its variants retire, its draft content is deleted, its Offer is deleted,
 * which frees its SKU and the variant SKUs and ends any price of it, and its photos leave. Answers the
 * object keys of the photos, to delete once the unit has committed. Refused `product.not-a-draft`.
 */
export async function discardOwnDraft(
  deps: DiscardDraftDependencies,
  context: CallContext,
  product: Product,
  sellerId: Id<'Seller'>,
  by: OfferActor,
  now: Temporal.Instant,
): Promise<Result<readonly string[], { readonly code: 'product.not-a-draft' }>> {
  const { market } = context;
  const productId = product.state.id;
  if (!product.discard(now).ok) return err({ code: 'product.not-a-draft' });
  await deps.products.save(market, product);
  await deps.outbox.append(context, product.pendingEvents);
  const offer = await deps.offerFinder.findOwnOnProduct(market, sellerId, productId);
  if (offer !== null) {
    // An open Offer can always be deleted; a refusal ends the unit, so none stays behind.
    const deleted = offer.delete({ now, actor: by });
    if (!deleted.ok) throw new Error(`discard-own-draft: ${deleted.error.code}`);
    await deps.offers.save(market, offer, by);
    await deps.sellUnits.releaseSkus(market, offer.state.id, now);
    await deps.outbox.append(context, offer.pendingEvents);
  }
  return ok(await removeDraftContent(deps, context, productId));
}

/** Deletes the draft content and the photos of a product; answers the object keys of the photos. */
export async function removeDraftContent(
  deps: Pick<DiscardDraftDependencies, 'workingCopies' | 'images'>,
  { market }: CallContext,
  productId: Id<'Product'>,
): Promise<readonly string[]> {
  await deps.workingCopies.delete(market, productId);
  const files: string[] = [];
  for (const image of await deps.images.list(market, productId)) {
    // A photo that cannot leave (a takedown's record) stays, with its files.
    if (await deps.images.deleteUnused(market, productId, image.id)) {
      files.push(...imageFileKeys(image));
    }
  }
  return files;
}
