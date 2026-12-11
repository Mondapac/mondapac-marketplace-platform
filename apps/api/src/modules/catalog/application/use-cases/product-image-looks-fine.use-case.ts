import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PRODUCT_APPROVE } from '../../contracts/permissions';
import { ProductImageLooksFineAudit } from '../../domain/audit';
import { isActingAsSession } from '../acting-as';
import { parseAdminImageIds } from '../images/admin-image-input';
import type { ProductImageRepository } from '../ports/product-image.repository';
import { invalid, type ValidationFailure } from '../own-reads/own-reads.shared';

export interface ProductImageLooksFineInput {
  readonly productId: string;
  readonly imageId: string;
  /** true: the admin accepts the photo's quality warnings; false: takes the mark back. */
  readonly looksFine: unknown;
}

export interface ProductImageLooksFineOutput {
  readonly looksFine: boolean;
}

export type ProductImageLooksFineFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'image.not-found' }
  | { readonly code: 'image.no-warning' }
  | ValidationFailure;

export interface ProductImageLooksFineDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly images: ProductImageRepository;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

/**
 * `product-image.looks-fine` (photo studio phase 3d-2): from the product version review an admin
 * who has seen a photo's quality warnings and accepts it marks it «Looks fine» (`looksFine`
 * true): the photo then leaves the Work queue row «Photo needs attention» and the Products list
 * filter photo=needs-attention until it is replaced (a new photo is checked again). `false` takes
 * the mark back. The warnings themselves stay (the seller still sees them). In one unit with its
 * audit row (before and after); the same state again changes nothing and writes no row.
 *
 * Rule: key `catalog.product.approve` (a reviewer who decides versions) and the admin population,
 * never in an acting-as session. A taken-down photo, one of another product or an unknown one is
 * `image.not-found`; a photo the studio has not checked or found nothing wrong with is
 * `image.no-warning`.
 */
export class ProductImageLooksFine extends UseCase<
  ProductImageLooksFineInput,
  ProductImageLooksFineOutput,
  ProductImageLooksFineFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-image-looks-fine',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_APPROVE.key] },
  };

  readonly #logger = new Logger('ProductImageLooksFine');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductImageLooksFineDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ProductImageLooksFineInput,
  ): Promise<Result<ProductImageLooksFineOutput, ProductImageLooksFineFailure>> {
    const result = await this.#mark(context, input);
    this.#logger.log({
      msg: 'catalog.product-image-looks-fine',
      code: result.ok ? (result.value.looksFine ? 'marked' : 'unmarked') : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #mark(
    context: CallContext,
    input: ProductImageLooksFineInput,
  ): Promise<Result<ProductImageLooksFineOutput, ProductImageLooksFineFailure>> {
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
    if (typeof input.looksFine !== 'boolean') return invalid('looksFine', 'type');
    const { looksFine } = input;
    const productId = ids.value.productId as Id<'Product'>;
    const imageId = ids.value.imageId as Id<'ProductImage'>;
    const { deps } = this;
    const outcome = await deps.unitOfWork.run<
      ProductImageLooksFineOutput,
      { readonly code: 'image.not-found' | 'image.no-warning' }
    >(market, async () => {
      const done = await deps.images.setLooksFine(market, productId, imageId, looksFine, {
        accountId: actor.accountId,
        at: deps.clock.now(),
      });
      if (done === 'not-found') return err({ code: 'image.not-found' as const });
      if (done === 'no-warning') return err({ code: 'image.no-warning' as const });
      if (done.before !== looksFine) {
        await deps.audit.record(
          context,
          ProductImageLooksFineAudit.entry(productId, {
            before: { imageId, looksFine: done.before },
            after: { imageId, looksFine },
          }),
        );
      }
      return ok({ looksFine });
    });
    if (!outcome.ok) {
      return err(
        outcome.error.code === 'image.not-found' || outcome.error.code === 'image.no-warning'
          ? outcome.error
          : { code: 'access.unavailable' },
      );
    }
    return ok(outcome.value);
  }
}
