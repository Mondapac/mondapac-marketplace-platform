import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import { ownedProduct } from '../images/own-product-access';
import { isStudioChoice, type ProductImageRepository } from '../ports/product-image.repository';
import type { ProductRepository } from '../ports/product.repository';
import { invalid, sellerOf, type ValidationFailure } from '../own-reads/own-reads.shared';

export interface OwnProductImageStudioChoiceInput {
  readonly productId: string;
  readonly imageId: string;
  /** `studio` (the default) or `original`. */
  readonly choice: unknown;
}

export type OwnProductImageStudioChoiceFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'image.not-found' }
  /** Mondapac forced this photo's Original (photo studio 3c): the studio version cannot be chosen. */
  | { readonly code: 'image.original-forced' }
  | ValidationFailure;

export interface OwnProductImageStudioChoiceDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly products: ProductRepository;
  readonly images: ProductImageRepository;
  readonly clock: Clock;
}

/**
 * `own-product.choose-image-version`: a seller chooses which version of one of their own photos the
 * shop shows, the studio version (the default) or the Original (photo studio 1d). It changes only
 * which of two files made from the same reviewed upload is served; nothing is re-reviewed. A photo
 * of another seller's product, an unknown photo and a taken-down photo answer one `image.not-found`.
 * The studio version of a photo whose Original an admin forced is `image.original-forced`.
 * Rule: key `catalog.own-product.edit`, the seller population.
 */
export class OwnProductImageStudioChoice extends UseCase<
  OwnProductImageStudioChoiceInput,
  { readonly choice: 'studio' | 'original' },
  OwnProductImageStudioChoiceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-product-image-studio-choice',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnProductImageStudioChoiceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OwnProductImageStudioChoiceInput,
  ): Promise<
    Result<{ readonly choice: 'studio' | 'original' }, OwnProductImageStudioChoiceFailure>
  > {
    const sellerId = sellerOf(context);
    if (sellerId === null || context.actor.kind !== 'authenticated') {
      return err({ code: 'access.denied' });
    }
    const { accountId } = context.actor;
    if (typeof input !== 'object' || input === null) return invalid('body', 'type');
    const product =
      typeof input.productId === 'string' ? parseId<'Product'>(input.productId) : null;
    if (product === null || !product.ok) return invalid('productId', 'format');
    const image = typeof input.imageId === 'string' ? parseId<'ProductImage'>(input.imageId) : null;
    if (image === null || !image.ok) return invalid('imageId', 'format');
    if (!isStudioChoice(input.choice)) return invalid('choice', 'unknown');
    const { choice } = input;
    const { market } = context;
    const { deps } = this;
    const outcome = await deps.unitOfWork.run<
      boolean,
      { readonly code: 'image.not-found' | 'image.original-forced' }
    >(market, async () => {
      const owned = await ownedProduct(deps.products, market, sellerId, product.value);
      if (owned === null) return err({ code: 'image.not-found' as const });
      const done = await deps.images.setStudioChoice(market, product.value, image.value, choice, {
        accountId,
        at: deps.clock.now(),
      });
      if (done === 'forced') return err({ code: 'image.original-forced' as const });
      return done ? ok(true) : err({ code: 'image.not-found' as const });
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
