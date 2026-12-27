import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ObjectStore } from '../../../../platform/storage/object-store';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import { ownedProduct } from '../images/own-product-access';
import type { SellerDraftingReader } from '../ports/seller-drafting.reader';
import { discardOwnDraft, type DiscardDraftDependencies } from '../products/discard-own-draft';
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

export interface OwnProductDeleteDependencies extends DiscardDraftDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly objectStore: ObjectStore;
  /** An approved seller, or one that drafts before approval (ADR-0071). */
  readonly drafting: SellerDraftingReader;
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
          return discardOwnDraft(deps, context, product, sellerId, by, deps.clock.now());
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
