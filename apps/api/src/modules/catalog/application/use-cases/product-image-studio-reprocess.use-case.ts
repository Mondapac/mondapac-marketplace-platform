import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PRODUCT_APPROVE } from '../../contracts/permissions';
import { ProductImageStudioReprocessAudit } from '../../domain/audit';
import { isActingAsSession } from '../acting-as';
import { parseAdminImageIds } from '../images/admin-image-input';
import {
  STUDIO_ENGINE_VERSION,
  type PhotoStudioRepository,
} from '../ports/photo-studio.repository';
import type { ProductImageRepository } from '../ports/product-image.repository';
import type { ValidationFailure } from '../own-reads/own-reads.shared';

export interface ProductImageStudioReprocessInput {
  readonly productId: string;
  readonly imageId: string;
}

export interface ProductImageStudioReprocessOutput {
  readonly queued: true;
  /** The settings version the photo is re-processed at. */
  readonly settingsVersion: number;
}

export type ProductImageStudioReprocessFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'image.not-found' }
  /** The Market's studio is off (or was never set up): nothing to re-process with. */
  | { readonly code: 'studio.off' }
  /** An admin re-process of this photo is already waiting or running. */
  | { readonly code: 'reprocess.pending' }
  | ValidationFailure;

export interface ProductImageStudioReprocessDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly images: ProductImageRepository;
  readonly photoStudio: PhotoStudioRepository;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/** The queue priority of an admin's re-process of one photo: a person waits for it (as for an upload). */
const ADMIN_REPROCESS_PRIORITY = 0;

/**
 * `product-image.studio-reprocess` (photo studio phase 3c, PR 2): from the product version review
 * an admin re-processes one photo of any product at the Market's current studio settings. In one
 * unit it queues a job that names the admin (outside the upload's key, at most one open per photo:
 * a second press while one waits is `reprocess.pending`) and writes the audit row. The photo
 * worker treats the job as Re-process all does: it never spends the seller's quota, and a
 * background removed before is kept rather than brought back when the cutout cannot run now. The
 * shop keeps the ready studio set until the new one is done; the seller's choice is unchanged.
 *
 * Rule: key `catalog.product.approve` (a reviewer who decides versions) and the admin population,
 * never in an acting-as session. A taken-down photo, one of another product or an unknown one is
 * `image.not-found`; with the studio off it is `studio.off`.
 */
export class ProductImageStudioReprocess extends UseCase<
  ProductImageStudioReprocessInput,
  ProductImageStudioReprocessOutput,
  ProductImageStudioReprocessFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-image-studio-reprocess',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_APPROVE.key] },
  };

  readonly #logger = new Logger('ProductImageStudioReprocess');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductImageStudioReprocessDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ProductImageStudioReprocessInput,
  ): Promise<Result<ProductImageStudioReprocessOutput, ProductImageStudioReprocessFailure>> {
    const result = await this.#reprocess(context, input);
    this.#logger.log({
      msg: 'catalog.product-image-studio-reprocess',
      code: result.ok ? 'queued' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #reprocess(
    context: CallContext,
    input: ProductImageStudioReprocessInput,
  ): Promise<Result<ProductImageStudioReprocessOutput, ProductImageStudioReprocessFailure>> {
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
    const productId = ids.value.productId as Id<'Product'>;
    const imageId = ids.value.imageId as Id<'ProductImage'>;
    const { deps } = this;
    type Refusal = { readonly code: 'image.not-found' | 'studio.off' | 'reprocess.pending' };
    const outcome = await deps.unitOfWork.run<number, Refusal>(market, async () => {
      const image = await deps.images.find(market, productId, imageId);
      if (image === null || image.state !== 'clean') {
        return err({ code: 'image.not-found' as const });
      }
      const settings = await deps.photoStudio.currentSettings(market);
      if (settings === null || !settings.enabled) return err({ code: 'studio.off' as const });
      const added = await deps.photoStudio.enqueue(market, {
        id: deps.ids.next<'PhotoStudioJob'>(),
        imageId,
        productId,
        settingsVersion: settings.version,
        engineVersion: STUDIO_ENGINE_VERSION,
        priority: ADMIN_REPROCESS_PRIORITY,
        createdAt: deps.clock.now(),
        reprocessRequestedBy: actor.accountId,
      });
      if (!added) return err({ code: 'reprocess.pending' as const });
      await deps.audit.record(
        context,
        ProductImageStudioReprocessAudit.entry(productId, {
          before: { imageId },
          after: { imageId, settingsVersion: settings.version },
        }),
      );
      return ok(settings.version);
    });
    if (!outcome.ok) {
      const { code } = outcome.error;
      return err(
        code === 'image.not-found' || code === 'studio.off' || code === 'reprocess.pending'
          ? { code }
          : { code: 'access.unavailable' },
      );
    }
    return ok({ queued: true, settingsVersion: outcome.value });
  }
}
