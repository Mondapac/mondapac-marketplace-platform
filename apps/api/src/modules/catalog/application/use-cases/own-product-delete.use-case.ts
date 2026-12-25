import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { ObjectStore } from '../../../../platform/storage/object-store';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import { ownedProduct } from '../images/own-product-access';
import type { OfferRepository } from '../ports/offer.repository';
import type { OwnOfferFinder } from '../ports/own-offer-finder';
import { imageFileKeys, type ProductImageRepository } from '../ports/product-image.repository';
import type { OfferSkuReleaser } from '../ports/offer-sell-unit.repository';
import type { ProductRepository } from '../ports/product.repository';
import type { SellerDraftingReader } from '../ports/seller-drafting.reader';
import type { WorkingCopyRemover } from '../ports/working-copy.repository';
import { productIdOf } from '../products/product-lifecycle';

export interface OwnProductDeleteInput {
  readonly productId: unknown;
}

export type OwnProductDeleteFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'seller.not-eligible' }
  | { readonly code: 'product.not-found' }
  | { readonly code: 'product.not-a-draft' }
  | { readonly code: 'conflict.stale' };

export interface OwnProductDeleteDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly products: ProductRepository;
  readonly offers: OfferRepository;
  readonly offerFinder: OwnOfferFinder;
  readonly workingCopies: WorkingCopyRemover;
  readonly sellUnits: OfferSkuReleaser;
  readonly images: ProductImageRepository;
  readonly objectStore: ObjectStore;
  /** An approved seller, or one that drafts before approval (ADR-0071). */
  readonly drafting: SellerDraftingReader;
  readonly outbox: OutboxWriter;
  readonly clock: Clock;
}

/**
 * `own-product.delete` (catalog design 4.1, `draft` to `discarded`; ADR-0071 decision 2): a seller
 * deletes a product of its own that was never submitted. In one unit the product is discarded (its
 * variants retire, one event each), its draft content is deleted, its Offer is deleted, which frees
 * its SKU and the variant SKUs and ends any price of it, and the photos leave; their files go after
 * the unit, as for one photo. The product's row stays with its code. A product that was ever
 * submitted is `product.not-a-draft`: it leaves the shop by a pause or by the platform's
 * withdrawal.
 *
 * Rule: key `catalog.own-product.edit`, the seller population and a seller that is approved or drafts
 * before approval. Another seller's product, a PLATFORM product, a deleted one and an unknown id are
 * one `product.not-found`.
 */
export class OwnProductDelete extends UseCase<
  OwnProductDeleteInput,
  { readonly deleted: true },
  OwnProductDeleteFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-product-delete',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
    whenSellerNotApproved: 'allow',
  };

  readonly #logger = new Logger('OwnProductDelete');

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnProductDeleteDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OwnProductDeleteInput,
  ): Promise<Result<{ readonly deleted: true }, OwnProductDeleteFailure>> {
    const result = await this.#delete(context, input);
    this.#logger.log({
      msg: 'catalog.own-product-delete',
      code: result.ok ? 'deleted' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #delete(
    context: CallContext,
    input: OwnProductDeleteInput,
  ): Promise<Result<{ readonly deleted: true }, OwnProductDeleteFailure>> {
    const { actor, market } = context;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'seller' ||
      actor.sellerId === null
    ) {
      return err({ code: 'access.denied' });
    }
    const { sellerId } = actor;
    const { deps } = this;
    if ((await deps.drafting.draftingEligibility(context)) === 'closed') {
      return err({ code: 'seller.not-eligible' });
    }
    const productId = productIdOf(input?.productId);
    if (productId === null) return err({ code: 'product.not-found' });
    const by = { kind: 'seller', accountId: actor.accountId } as const;
    try {
      const outcome = await deps.unitOfWork.run<readonly string[], OwnProductDeleteFailure>(
        market,
        async () => {
          const product = await ownedProduct(deps.products, market, sellerId, productId);
          if (product === null) return err({ code: 'product.not-found' } as const);
          const now = deps.clock.now();
          if (!product.discard(now).ok) return err({ code: 'product.not-a-draft' } as const);
          await deps.products.save(market, product);
          await deps.outbox.append(context, product.pendingEvents);
          await deps.workingCopies.delete(market, productId);
          const offer = await deps.offerFinder.findOwnOnProduct(market, sellerId, productId);
          if (offer !== null) {
            // An open Offer can always be deleted; a refusal ends the unit, so none stays behind.
            const deleted = offer.delete({ now, actor: by });
            if (!deleted.ok) throw new Error(`own-product.delete: ${deleted.error.code}`);
            await deps.offers.save(market, offer, by);
            await deps.sellUnits.releaseSkus(market, offer.state.id, now);
            await deps.outbox.append(context, offer.pendingEvents);
          }
          const files: string[] = [];
          for (const image of await deps.images.list(market, productId)) {
            // A photo that cannot leave (a takedown's record) stays, with its files.
            if (await deps.images.deleteUnused(market, productId, image.id)) {
              files.push(...imageFileKeys(image));
            }
          }
          return ok(files);
        },
      );
      if (!outcome.ok) return outcome;
      await Promise.all(
        outcome.value.map((key) => deps.objectStore.delete(key).catch(() => undefined)),
      );
      return ok({ deleted: true });
    } catch (error) {
      if (error instanceof StaleAggregateError) return err({ code: 'conflict.stale' });
      throw error;
    }
  }
}
