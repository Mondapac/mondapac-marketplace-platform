import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { BrandState } from '../../domain/brand';
import { BrandSimilarityIndex, type SimilarBrand } from '../../domain/brand-similarity';
import type { BrandReader } from '../ports/brand.reader';

/** The most active brands one comparison reads; the caller logs when there are more. */
export const SIMILAR_BRANDS_READ_MAX = 20_000;
/** The most similar brands the card of a proposal lists. */
export const SIMILAR_BRANDS_SHOWN = 5;

/** The Similar column of a proposal: its nearest active brand and how many more there are. */
export interface BrandSimilarSummary {
  readonly id: string;
  readonly name: string;
  /** Similar brands besides the nearest one. */
  readonly others: number;
}

export interface SimilarBrandsRead {
  /** Per brand asked for: its similar active brands, the nearest first (maybe none). */
  readonly byBrand: ReadonlyMap<Id<'Brand'>, readonly SimilarBrand[]>;
  /** True when there are more active brands than {@link SIMILAR_BRANDS_READ_MAX}. */
  readonly capped: boolean;
}

/**
 * The active brands similar to each of these brands, by name (brands upgrade PR 4.1). The active
 * brands are read once for all of them, and not at all when there is nothing to compare.
 */
export async function similarBrandsOf(
  reader: BrandReader,
  market: MarketContext,
  brands: readonly Pick<BrandState, 'id' | 'name'>[],
): Promise<SimilarBrandsRead> {
  if (brands.length === 0) return { byBrand: new Map(), capped: false };
  const read = await reader.activeSpellings(market, SIMILAR_BRANDS_READ_MAX + 1);
  const index = new BrandSimilarityIndex(read.slice(0, SIMILAR_BRANDS_READ_MAX));
  return {
    byBrand: new Map(brands.map((brand) => [brand.id, index.similarTo(brand.name, brand.id)])),
    capped: read.length > SIMILAR_BRANDS_READ_MAX,
  };
}

/** The brands of a list that wait for a decision: only these have a Similar column. */
export const proposalsAmong = (rows: readonly BrandState[]): readonly BrandState[] =>
  rows.filter((row) => row.status === 'draft');

export function similarSummaryOf(
  similar: readonly SimilarBrand[] | undefined,
): BrandSimilarSummary | null {
  const nearest = similar?.[0];
  return nearest === undefined
    ? null
    : { id: nearest.id, name: nearest.name, others: similar!.length - 1 };
}
