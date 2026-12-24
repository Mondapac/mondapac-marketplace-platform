import type { Id, MarketContext } from '@mondapac/shared-kernel';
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

/** More than one spelling can have: one brand by alias, and the brands with that very name. */
const HOLDERS_READ = 50;

/** What an archived brand would bring to the brand it is merged into. */
export interface ArchivedSourceSpellings {
  /** Whether the target took its name or one of its spellings: only then may it be merged there. */
  readonly takenByTarget: boolean;
  /**
   * Its name and its set-aside spellings that no third brand holds, the name first (when free):
   * what the target answers to after the merge, and whose products without a brand it gets.
   */
  readonly spellings: readonly string[];
}

/**
 * The way out of a refused Restore: a brand archived without a merge goes into the brand that took
 * its name or a spelling. Any other archived brand stays where it is (Restore brings it back).
 */
export async function archivedSourceSpellings(
  brands: BrandRepository,
  market: MarketContext,
  source: Pick<BrandState, 'id' | 'name'>,
  targetId: Id<'Brand'>,
): Promise<ArchivedSourceSpellings> {
  let takenByTarget = false;
  const spellings: string[] = [];
  for (const spelling of [source.name, ...(await brands.asideAliasesOf(market, source.id))]) {
    const holders = await brands.spellingHolders(market, spelling, source.id, HOLDERS_READ);
    if (holders.some((holder) => holder.id === targetId)) takenByTarget = true;
    if (holders.every((holder) => holder.id === targetId)) spellings.push(spelling);
  }
  return { takenByTarget, spellings };
}
