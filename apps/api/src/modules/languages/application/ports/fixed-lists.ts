import type { MarketContext } from '@mondapac/shared-kernel';
import type { FixedListCount } from '../../domain/publish-gate';

/**
 * The counts of the fixed lists (categories, attributes, values, tags, certificates) for one
 * language, from the modules that own them. Null when an owner is not bound or a count failed: the
 * gate's fixed-lists check is then not done (fail closed). Called outside any unit.
 */
export interface FixedListsReader {
  /** Every list the gate must count. */
  readonly expectedLists: readonly string[];
  count(market: MarketContext, language: string): Promise<readonly FixedListCount[] | null>;
}

export const FIXED_LISTS_READER = Symbol('FIXED_LISTS_READER');
