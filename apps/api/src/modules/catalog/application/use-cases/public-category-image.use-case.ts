import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ObjectStore } from '../../../../platform/storage/object-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { MAX_TREE_DEPTH } from '../../domain/category-tree';
import type { CategoryImageStore, StoredCategoryRendition } from '../ports/category-image.store';
import { isRenditionSize } from '../ports/product-image.repository';

export interface PublicCategoryImageInput {
  readonly imageId: unknown;
  /** `thumb`, `medium` or `large`. */
  readonly size: unknown;
}

export interface PublicCategoryImageOutput {
  readonly bytes: Buffer;
  /** Always `image/jpeg`: every rendition is written by the server. */
  readonly contentType: 'image/jpeg';
}

export type PublicCategoryImageFailure =
  { readonly code: 'category-image.not-found' } | { readonly code: 'access.unavailable' };

export interface PublicCategoryImageDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly categoryImages: CategoryImageStore;
  readonly objectStore: ObjectStore;
}

/**
 * `catalog.public-category-image` (panel-site links PR 5): the bytes of one rendition of a
 * category picture for the buyer site's `<img>`, with no session. Rule `anonymous`: only the
 * current picture of a category the site shows. A picture that was replaced, or whose category is
 * hidden, archived, merged or below a hidden one (the rules of `liveCategoryTree`), is the same
 * `category-image.not-found` as an unknown id. The key is read from the stored rendition row,
 * never built from the request, and the bytes are checked against the stored hash.
 */
export class PublicCategoryImageView extends UseCase<
  PublicCategoryImageInput,
  PublicCategoryImageOutput,
  PublicCategoryImageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.public-category-image',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('PublicCategoryImageView');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublicCategoryImageDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PublicCategoryImageInput,
  ): Promise<Result<PublicCategoryImageOutput, PublicCategoryImageFailure>> {
    const notFound = err({ code: 'category-image.not-found' } as const);
    const image =
      typeof input?.imageId === 'string' ? parseId<'CategoryImage'>(input.imageId) : null;
    if (image === null || !image.ok) return notFound;
    const size = input.size;
    if (typeof size !== 'string' || !isRenditionSize(size)) return notFound;
    const { market } = context;
    const { deps } = this;
    let rendition: StoredCategoryRendition | null;
    try {
      const read = await deps.unitOfWork.run(
        market,
        async () => {
          const current = await deps.categoryImages.currentRendition(market, image.value, size);
          if (current === null || !(await this.shown(market, current.categoryId))) return ok(null);
          return ok(current.rendition);
        },
        { readOnly: true },
      );
      if (!read.ok) return err({ code: 'access.unavailable' });
      rendition = read.value;
    } catch {
      return err({ code: 'access.unavailable' });
    }
    if (rendition === null) return notFound;
    try {
      const bytes = await deps.objectStore.get(rendition.objectKey);
      if (bytes === null) return notFound;
      if (!createHash('sha256').update(bytes).digest().equals(rendition.sha256)) {
        this.#logger.error({
          msg: 'catalog.public-category-image.hash-mismatch',
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        return err({ code: 'access.unavailable' });
      }
      return ok({ bytes, contentType: 'image/jpeg' });
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }

  /**
   * Whether the site shows this category: active, and no hidden category above it. A merged
   * ancestor is followed to the one it was merged into and an archived one is passed over, as in
   * `liveCategoryTree`. A missing link or a chain longer than any tree is not shown.
   */
  private async shown(market: MarketContext, categoryId: Id<'Category'>): Promise<boolean> {
    let next: Id<'Category'> | null = categoryId;
    for (let steps = 0; next !== null; steps += 1) {
      if (steps > MAX_TREE_DEPTH * 2) return false;
      const node = await this.deps.categoryImages.standing(market, next);
      if (node === null || node.status === 'hidden') return false;
      if (steps === 0 && node.status !== 'active') return false;
      if (node.status === 'merged' && node.mergedIntoId === null) return false;
      next = node.status === 'merged' ? node.mergedIntoId : node.parentId;
    }
    return true;
  }
}
