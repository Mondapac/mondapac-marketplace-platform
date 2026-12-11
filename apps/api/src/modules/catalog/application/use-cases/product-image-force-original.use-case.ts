import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PRODUCT_APPROVE } from '../../contracts/permissions';
import { ProductImageOriginalForcedAudit } from '../../domain/audit';
import { isActingAsSession } from '../acting-as';
import { parseAdminImageIds } from '../images/admin-image-input';
import type { ProductImageRepository } from '../ports/product-image.repository';
import { invalid, type ValidationFailure } from '../own-reads/own-reads.shared';

export interface ProductImageForceOriginalInput {
  readonly productId: string;
  readonly imageId: string;
  /** true: force the Original and lock it; false: lift the lock. */
  readonly forced: unknown;
}

export interface ProductImageForceOriginalOutput {
  readonly forced: boolean;
  /** The version the shop shows now. */
  readonly choice: 'studio' | 'original';
}

export type ProductImageForceOriginalFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'image.not-found' }
  | ValidationFailure;

export interface ProductImageForceOriginalDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly images: ProductImageRepository;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

/**
 * `product-image.force-original` (photo studio phase 3c, PR 2): from the product version review an
 * admin makes the shop show a photo's Original and locks that choice (`forced` true), or lifts the
 * lock (`forced` false: the Original stays chosen and the seller may choose the studio version
 * again). While locked, neither the seller nor the product form can choose the studio version
 * (`image.original-forced`). In one unit with its audit row (before and after: choice and lock);
 * the same state again changes nothing and writes no row.
 *
 * Rule: key `catalog.product.approve` (a reviewer who decides versions) and the admin population,
 * never in an acting-as session. A taken-down photo, one of another product or an unknown one is
 * `image.not-found`.
 */
export class ProductImageForceOriginal extends UseCase<
  ProductImageForceOriginalInput,
  ProductImageForceOriginalOutput,
  ProductImageForceOriginalFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-image-force-original',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_APPROVE.key] },
  };

  readonly #logger = new Logger('ProductImageForceOriginal');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductImageForceOriginalDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ProductImageForceOriginalInput,
  ): Promise<Result<ProductImageForceOriginalOutput, ProductImageForceOriginalFailure>> {
    const result = await this.#force(context, input);
    this.#logger.log({
      msg: 'catalog.product-image-force-original',
      code: result.ok ? (result.value.forced ? 'forced' : 'lifted') : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #force(
    context: CallContext,
    input: ProductImageForceOriginalInput,
  ): Promise<Result<ProductImageForceOriginalOutput, ProductImageForceOriginalFailure>> {
    const { actor, market } = context;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'admin' ||
      isActingAsSession(actor)
    ) {
      return err({ code: 'access.denied' });
    }
    const ids = parseAdminImageIds(input, ['productId', 'imageId']);
    if (!ids.ok) return ids;
    if (typeof input.forced !== 'boolean') return invalid('forced', 'type');
    const { forced } = input;
    const productId = ids.value.productId as Id<'Product'>;
    const imageId = ids.value.imageId as Id<'ProductImage'>;
    const { deps } = this;
    const outcome = await deps.unitOfWork.run<
      ProductImageForceOriginalOutput,
      { readonly code: 'image.not-found' }
    >(market, async () => {
      const image = await deps.images.find(market, productId, imageId);
      if (image === null || image.state !== 'clean') {
        return err({ code: 'image.not-found' as const });
      }
      const before = {
        imageId,
        choice: image.studio?.choice ?? 'studio',
        forced: image.studio?.originalForced === true,
      };
      const after = { imageId, choice: forced ? 'original' : before.choice, forced };
      if (before.choice === after.choice && before.forced === after.forced) {
        return ok({ forced, choice: after.choice });
      }
      const done = await deps.images.setOriginalForced(market, productId, imageId, forced, {
        accountId: actor.accountId,
        at: deps.clock.now(),
      });
      if (!done) return err({ code: 'image.not-found' as const });
      await deps.audit.record(
        context,
        ProductImageOriginalForcedAudit.entry(productId, { before, after }),
      );
      return ok({ forced, choice: after.choice });
    });
    if (!outcome.ok) {
      return err(
        outcome.error.code === 'image.not-found' ? outcome.error : { code: 'access.unavailable' },
      );
    }
    return ok(outcome.value);
  }
}
