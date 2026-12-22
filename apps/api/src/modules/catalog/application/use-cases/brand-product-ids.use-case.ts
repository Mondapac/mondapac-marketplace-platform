import { ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_BRAND_PRODUCT_IDS,
  type BrandProductIds,
  type CatalogValidationFailed,
} from '../../contracts/catalog.facade';
import { isBrandSlug } from '../../domain/brand';
import type { BrandReader } from '../ports/brand.reader';

export interface BrandProductIdsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brandReader: BrandReader;
}

/**
 * `catalog.brand-product-ids`: the ids of the live products of an active brand in the request's
 * Market, for `search` to list a brand page's products. Rule `anonymous`; ids only. A product is
 * live by the same rule as the brand page's count (published, with an Offer on sale). A slug that
 * is malformed, unknown, a draft or archived brand is one empty answer. Reads one more than
 * {@link MAX_BRAND_PRODUCT_IDS} to say whether the list was cut. One read-only unit. A showcase
 * names its brand by id instead (`brandId`): a malformed or unknown id is the same empty answer.
 */
export type BrandProductIdsInput = { readonly slug: string } | { readonly brandId: string };

export class BrandProductIdsQuery extends UseCase<
  BrandProductIdsInput,
  BrandProductIds,
  CatalogValidationFailed
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-product-ids',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandProductIdsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandProductIdsInput,
  ): Promise<Result<BrandProductIds, CatalogValidationFailed>> {
    const none = ok({ productIds: [], truncated: false });
    const byId = input !== null && typeof input === 'object' && 'brandId' in input;
    const brandId =
      byId && typeof input.brandId === 'string' ? parseId<'Brand'>(input.brandId) : null;
    if (
      byId ? brandId === null || !brandId.ok : !isBrandSlug((input as { slug?: unknown })?.slug)
    ) {
      return none;
    }
    const { market } = context;
    return this.deps.unitOfWork.run<BrandProductIds, CatalogValidationFailed>(
      market,
      async () => {
        const ids =
          brandId !== null && brandId.ok
            ? await this.deps.brandReader.liveProductIdsById(
                market,
                brandId.value,
                MAX_BRAND_PRODUCT_IDS + 1,
              )
            : await this.deps.brandReader.liveProductIds(
                market,
                (input as { readonly slug: string }).slug,
                MAX_BRAND_PRODUCT_IDS + 1,
              );
        return ok({
          productIds: ids.slice(0, MAX_BRAND_PRODUCT_IDS),
          truncated: ids.length > MAX_BRAND_PRODUCT_IDS,
        });
      },
      { readOnly: true },
    );
  }
}
