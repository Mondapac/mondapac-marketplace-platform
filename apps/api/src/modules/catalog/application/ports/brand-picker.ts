import type { MarketContext } from '@mondapac/shared-kernel';
import type { BrandState } from '../../domain/brand';

/** An active brand the picker may offer, with its other spellings. */
export interface BrandPickCandidate {
  readonly brand: BrandState;
  readonly aliases: readonly string[];
}

/**
 * The reads behind the Brand field of the product form (brands v2 phase 4): the active brands a
 * typed text finds, and the brand a text would be linked to when the product is published. Brands
 * are shared by every Market; the reads run in the open unit of the use case.
 */
export interface BrandPicker {
  /**
   * Active brands whose name, slug or one of whose aliases contains the text (any case); with no
   * text, the first active brands by name. The names that start with the text (at most `limit`)
   * always come first, then up to `limit` other matches by name, each brand once; the caller
   * ranks them.
   */
  findActive(
    market: MarketContext,
    search: string | null,
    limit: number,
  ): Promise<readonly BrandPickCandidate[]>;

  /**
   * The active brand the text names by the publish rule of {@link BrandAssigner}: exact name, slug,
   * name apart from case when exactly one brand has it, then alias apart from case. Null when it
   * names none.
   */
  resolve(market: MarketContext, value: string): Promise<BrandState | null>;
}

export const BRAND_PICKER = Symbol('BRAND_PICKER');
