import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PLATFORM_PRODUCT_EDIT } from '../../contracts/permissions';
import { ProductImageStudioChoiceAudit } from '../../domain/audit';
import { parseAdminImageIds } from '../images/admin-image-input';
import { editablePlatformProduct } from '../images/platform-product-access';
import { isStudioChoice, type ProductImageRepository } from '../ports/product-image.repository';
import type { ProductRepository } from '../ports/product.repository';
import { invalid, type ValidationFailure } from '../own-reads/own-reads.shared';

export interface PlatformProductImageStudioChoiceInput {
  readonly productId: string;
  readonly imageId: string;
  readonly choice: unknown;
}

export type PlatformProductImageStudioChoiceFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'image.not-found' }
  /** An admin forced this photo's Original (photo studio 3c): lift it in the version review first. */
  | { readonly code: 'image.original-forced' }
  | ValidationFailure;

export interface PlatformProductImageStudioChoiceDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly products: ProductRepository;
  readonly images: ProductImageRepository;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

/**
 * `platform-product.choose-image-version`: an admin chooses which version of a photo of a live
 * PLATFORM product the shop shows, the studio version (the default) or the Original (photo studio
 * 1d). Audited. Rule: key `catalog.platform-product.edit` and the admin population.
 */
export class PlatformProductImageStudioChoice extends UseCase<
  PlatformProductImageStudioChoiceInput,
  { readonly choice: 'studio' | 'original' },
  PlatformProductImageStudioChoiceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.platform-product-image-studio-choice',
    rule: { kind: 'permissions', allOf: [CATALOG_PLATFORM_PRODUCT_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlatformProductImageStudioChoiceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PlatformProductImageStudioChoiceInput,
  ): Promise<
    Result<{ readonly choice: 'studio' | 'original' }, PlatformProductImageStudioChoiceFailure>
  > {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const ids = parseAdminImageIds(input, ['productId', 'imageId']);
    if (!ids.ok) return ids;
    if (!isStudioChoice(input.choice)) return invalid('choice', 'unknown');
    const { choice } = input;
    const productId = ids.value.productId as Id<'Product'>;
    const imageId = ids.value.imageId as Id<'ProductImage'>;
    const { deps } = this;
    const outcome = await deps.unitOfWork.run<
      boolean,
      { readonly code: 'image.not-found' | 'image.original-forced' }
    >(market, async () => {
      const product = await editablePlatformProduct(deps.products, market, productId);
      const found = product === null ? null : await deps.images.find(market, productId, imageId);
      if (found === null || found.state !== 'clean') {
        return err({ code: 'image.not-found' as const });
      }
      const before = found.studio?.choice ?? 'studio';
      const done = await deps.images.setStudioChoice(market, productId, imageId, choice, {
        accountId: actor.accountId,
        at: deps.clock.now(),
      });
      if (done === 'forced') return err({ code: 'image.original-forced' as const });
      if (!done) return err({ code: 'image.not-found' as const });
      await deps.audit.record(
        context,
        ProductImageStudioChoiceAudit.entry(productId, {
          before: { imageId, choice: before },
          after: { imageId, choice },
        }),
      );
      return ok(true);
    });
    if (!outcome.ok) {
      const { code } = outcome.error;
      return err(
        code === 'image.not-found' || code === 'image.original-forced'
          ? { code }
          : { code: 'access.unavailable' },
      );
    }
    return ok({ choice });
  }
}
