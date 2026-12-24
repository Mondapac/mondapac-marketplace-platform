import type { MarketContext } from '@mondapac/shared-kernel';
import type { BrandState } from '../../domain/brand';
import type { BrandRepository } from '../ports/brand.repository';
import { SIMILAR_LIMIT, similarOf, type SimilarBrand } from '../use-cases/brand-create.use-case';

/** A spelling that another brand answers to, with the brands that do. */
export interface SpellingTaken {
  readonly code: 'brand.alias-taken';
  readonly alias: string;
  readonly brands: readonly SimilarBrand[];
}

/**
 * Whether an archived brand may come back with its name and these spellings (brands upgrade PR
 * 2.3): the first one that another brand took meanwhile, as an alias or as the name of a brand that
 * is not archived; null when all are free. The name comes first. `partner` is a brand whose hold
 * does not count: the target of the merge an Undo takes back.
 */
export async function takenSpelling(
  brands: BrandRepository,
  market: MarketContext,
  brand: Pick<BrandState, 'id' | 'name'>,
  spellings: readonly string[],
  partner: string | null = null,
): Promise<SpellingTaken | null> {
  for (const spelling of [brand.name, ...spellings]) {
    const holders = (
      await brands.spellingHolders(market, spelling, brand.id, SIMILAR_LIMIT)
    ).filter((holder) => holder.id !== partner);
    if (holders.length > 0) {
      return { code: 'brand.alias-taken', alias: spelling, brands: holders.map(similarOf) };
    }
  }
  return null;
}
