import type { MarketContext } from '@mondapac/shared-kernel';
import { brandNameKey, type BrandState } from '../../domain/brand';
import type { BrandRepository } from '../ports/brand.repository';
import { SIMILAR_LIMIT, similarOf, type SimilarBrand } from '../use-cases/brand-create.use-case';

/** Another brand already answers to the wanted name. */
export interface NearDuplicate {
  readonly code: 'brand.near-duplicate';
  readonly brands: readonly SimilarBrand[];
}

/**
 * Whether a brand may be renamed to `name`: the look-alikes when the name's key changes and
 * another brand that is not archived has the new one, or null. Runs in the save's unit.
 */
export async function renamedLikeAnother(
  brands: BrandRepository,
  market: MarketContext,
  brand: Pick<BrandState, 'id' | 'nameKey'>,
  name: string,
): Promise<NearDuplicate | null> {
  const nameKey = brandNameKey(name);
  if (nameKey === brand.nameKey) return null;
  const similar = (await brands.similarTo(market, { name, nameKey, limit: SIMILAR_LIMIT + 1 }))
    .filter((other) => other.id !== brand.id)
    .slice(0, SIMILAR_LIMIT);
  return similar.length === 0
    ? null
    : { code: 'brand.near-duplicate', brands: similar.map(similarOf) };
}
