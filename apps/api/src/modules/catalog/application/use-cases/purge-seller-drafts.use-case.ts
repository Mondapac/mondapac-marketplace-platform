import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ObjectStore } from '../../../../platform/storage/object-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  discardOwnDraft,
  removeDraftContent,
  type DiscardDraftDependencies,
} from '../products/discard-own-draft';
import type { SellerPurgeMark } from '../../../sellers';
import type { SellerDraftsReader } from '../ports/seller-drafts.reader';

const PRODUCTS_PER_READ = 100;

export interface PurgeSellerDraftsDependencies extends DiscardDraftDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellerDrafts: SellerDraftsReader;
  readonly purgeMark: SellerPurgeMark;
  readonly objectStore: ObjectStore;
  readonly clock: Clock;
}

export interface PurgedSellerDrafts {
  readonly discarded: number;
  /** Discarded before; what was left of its content went now. */
  readonly tidied: number;
  /** More than a draft: nothing was deleted, a person looks. */
  readonly left: number;
}

/**
 * The handler `catalog.purge-seller-drafts` (seller sign-up PR 0.6b; ADR-0071). Rule `system`, from
 * the subscription on `sellers.seller-file-purged.v1`: every product draft of a seller whose
 * application was purged, by `sellers`' lasting mark and not by the event alone, goes the way of `own-product.delete`, by the system, each in a unit of its own:
 * draft content, photos with their files, the Offer and its SKUs. Products discarded before lose what
 * was left of their content. A product that was ever submitted is never touched: `sellers` purges no
 * such seller, so one found here is logged as an error. Safe to repeat: a repeat finds only discarded
 * products. The rows of the discarded products and deleted Offers stay (catalog design, Q-K2).
 */
export class PurgeSellerDrafts extends UseCase<
  { readonly sellerId: Id<'Seller'> },
  PurgedSellerDrafts,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.purge-seller-drafts',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('PurgeSellerDrafts');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurgeSellerDraftsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { sellerId }: { readonly sellerId: Id<'Seller'> },
  ): Promise<Result<PurgedSellerDrafts, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const done = { discarded: 0, tidied: 0, left: 0 };
    if (!(await this.deps.purgeMark.wasPurged(context, sellerId))) {
      this.#logger.error({
        msg: 'catalog.purge-seller-drafts.not-purged',
        sellerId,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return ok(done);
    }
    let after: Id<'Product'> | null = null;
    for (;;) {
      const place: Id<'Product'> | null = after;
      const page: Result<readonly Id<'Product'>[], never> = await this.deps.unitOfWork.run<
        readonly Id<'Product'>[],
        never
      >(
        market,
        async () =>
          ok(await this.deps.sellerDrafts.productsOf(market, sellerId, place, PRODUCTS_PER_READ)),
        { readOnly: true },
      );
      if (!page.ok) return page;
      for (const productId of page.value) {
        done[await this.#purge(context, sellerId, productId)] += 1;
      }
      if (page.value.length < PRODUCTS_PER_READ) break;
      after = page.value.at(-1)!;
    }
    this.#logger[done.left > 0 ? 'error' : 'log']({
      msg: 'catalog.purge-seller-drafts',
      sellerId,
      ...done,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(done);
  }

  /** One product in one unit. A fault throws: the event is delivered again. */
  async #purge(
    context: CallContext,
    sellerId: Id<'Seller'>,
    productId: Id<'Product'>,
  ): Promise<keyof PurgedSellerDrafts> {
    const { deps } = this;
    const { market } = context;
    const by = { kind: 'system', accountId: null } as const;
    const unit = await deps.unitOfWork.run<
      { readonly did: 'discarded' | 'tidied'; readonly files: readonly string[] },
      'left'
    >(market, async () => {
      const product = await deps.products.findById(market, productId);
      if (
        product === null ||
        product.state.scope !== 'SELLER' ||
        product.state.ownerSellerId !== sellerId
      ) {
        return err('left');
      }
      if (product.state.status === 'discarded') {
        return ok({
          did: 'tidied',
          files: await removeDraftContent(deps, context, productId),
        } as const);
      }
      const discarded = await discardOwnDraft(
        deps,
        context,
        product,
        sellerId,
        by,
        deps.clock.now(),
      );
      return discarded.ok
        ? ok({ did: 'discarded', files: discarded.value } as const)
        : err('left' as const);
    });
    if (!unit.ok) return 'left';
    await Promise.all(
      unit.value.files.map((key) => deps.objectStore.delete(key).catch(() => undefined)),
    );
    return unit.value.did;
  }
}
