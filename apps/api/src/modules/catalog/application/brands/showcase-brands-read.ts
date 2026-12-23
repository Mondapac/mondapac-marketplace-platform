import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_BRAND_NAMES,
  MAX_BRAND_PRODUCT_IDS,
  MAX_SHOWCASE_BRAND_CARDS,
  MAX_SHOWCASE_BRAND_PRODUCTS,
  type CatalogValidationFailed,
  type ShowcaseBrandsAnswer,
  type ShowcaseBrandsInput,
} from '../../contracts/catalog.facade';
import { isBrandSlug } from '../../domain/brand';
import type { BrandReader } from '../ports/brand.reader';

export interface ShowcaseBrandsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brandReader: BrandReader;
}

const invalid = (path: string, code: string): Result<never, CatalogValidationFailed> =>
  err({ code: 'validation.failed', fields: [{ path, code }] });

const brandIdsOf = (values: readonly unknown[]): Id<'Brand'>[] => {
  const ids: Id<'Brand'>[] = [];
  for (const value of values) {
    const parsed = typeof value === 'string' ? parseId<'Brand'>(value) : null;
    if (parsed !== null && parsed.ok && !ids.includes(parsed.value)) ids.push(parsed.value);
  }
  return ids;
};

/**
 * The read behind `catalog.showcase-brands` and its `-system` twin (one read-only unit). A list
 * over its cap is refused whole (`validation.failed`); a bad, unknown, inactive or (all but
 * `names`) empty brand is simply absent.
 */
export async function readShowcaseBrands(
  deps: ShowcaseBrandsDependencies,
  context: CallContext,
  input: ShowcaseBrandsInput,
): Promise<Result<ShowcaseBrandsAnswer, CatalogValidationFailed>> {
  const { market } = context;
  const kind = (input as { kind?: unknown } | null)?.kind;
  if (kind === 'cards') {
    const raw = (input as { brandIds?: unknown }).brandIds;
    if (!Array.isArray(raw)) return invalid('brandIds', 'type');
    if (raw.length > MAX_SHOWCASE_BRAND_CARDS) return invalid('brandIds', 'count');
    const ids = brandIdsOf(raw);
    return deps.unitOfWork.run<ShowcaseBrandsAnswer, CatalogValidationFailed>(
      market,
      async () => {
        const live = new Map(
          (await deps.brandReader.liveBrandsByIds(market, ids)).map((brand) => [brand.id, brand]),
        );
        return ok({
          kind: 'cards',
          brands: ids.flatMap((id) => {
            const brand = live.get(id);
            return brand === undefined
              ? []
              : [
                  {
                    id: brand.id,
                    slug: brand.slug,
                    name: brand.name,
                    logoImageId: brand.logoImageId,
                    logoAlt: brand.logoAlt,
                  },
                ];
          }),
        });
      },
      { readOnly: true },
    );
  }
  if (kind === 'names') {
    const raw = (input as { brandIds?: unknown }).brandIds;
    if (!Array.isArray(raw)) return invalid('brandIds', 'type');
    if (raw.length > MAX_BRAND_NAMES) return invalid('brandIds', 'count');
    const ids = brandIdsOf(raw);
    return deps.unitOfWork.run<ShowcaseBrandsAnswer, CatalogValidationFailed>(
      market,
      async () =>
        ok({
          kind: 'names',
          // `byIds` answers every status; a proposal or an archived brand never leaves here.
          brands: (ids.length === 0 ? [] : await deps.brandReader.byIds(market, ids))
            .filter((brand) => brand.status === 'active')
            .map(({ id, slug, name }) => ({ id, slug, name })),
        }),
      { readOnly: true },
    );
  }
  if (kind === 'product-brands') {
    const raw = (input as { productIds?: unknown }).productIds;
    if (!Array.isArray(raw)) return invalid('productIds', 'type');
    if (raw.length > MAX_SHOWCASE_BRAND_PRODUCTS) return invalid('productIds', 'count');
    const ids: Id<'Product'>[] = [];
    for (const value of raw) {
      const parsed = typeof value === 'string' ? parseId<'Product'>(value) : null;
      if (parsed !== null && parsed.ok) ids.push(parsed.value);
    }
    return deps.unitOfWork.run<ShowcaseBrandsAnswer, CatalogValidationFailed>(
      market,
      async () =>
        ok({
          kind: 'product-brands',
          brands: await deps.brandReader.brandIdsOfLiveProducts(market, ids),
        }),
      { readOnly: true },
    );
  }
  if (kind === 'brand-products') {
    const [brandId] = brandIdsOf([(input as { brandId?: unknown }).brandId]);
    if (brandId === undefined) {
      return ok({ kind: 'brand-products', products: { productIds: [], truncated: false } });
    }
    return deps.unitOfWork.run<ShowcaseBrandsAnswer, CatalogValidationFailed>(
      market,
      async () => {
        const ids = await deps.brandReader.liveProductIdsById(
          market,
          brandId,
          MAX_BRAND_PRODUCT_IDS + 1,
        );
        return ok({
          kind: 'brand-products',
          products: {
            productIds: ids.slice(0, MAX_BRAND_PRODUCT_IDS),
            truncated: ids.length > MAX_BRAND_PRODUCT_IDS,
          },
        });
      },
      { readOnly: true },
    );
  }
  if (kind === 'by-slug') {
    const slug = (input as { slug?: unknown }).slug;
    if (typeof slug !== 'string') return invalid('slug', 'type');
    if (!isBrandSlug(slug)) return ok({ kind: 'by-slug', brandId: null });
    return deps.unitOfWork.run<ShowcaseBrandsAnswer, CatalogValidationFailed>(
      market,
      async () => {
        const found = await deps.brandReader.publicBySlug(market, slug);
        return ok({ kind: 'by-slug', brandId: found?.brand.id ?? null });
      },
      { readOnly: true },
    );
  }
  return invalid('kind', 'unknown');
}
