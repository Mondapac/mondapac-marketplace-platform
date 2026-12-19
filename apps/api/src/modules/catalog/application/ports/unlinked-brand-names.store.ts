import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { BrandState } from '../../domain/brand';
import type { IgnoredNameRecord, UnlinkedTextRow } from '../brands/unlinked-names';

/**
 * The store behind the Unlinked names page (brands v2 phase 3). It reads `products.brand_text` and
 * `brand_text_key` of the request's Market (written by each publish) and the Market's ignored
 * names; every method runs in the open unit of the use case.
 */
export interface UnlinkedBrandNamesStore {
  /**
   * The (name key, spelling, owning seller) rows of the published products of the Market that
   * have a brand text and no brand, with their product count; at most `limit` rows, in no
   * particular order (the caller asks for one more to see that the read was cut).
   */
  textRows(market: MarketContext, limit: number): Promise<readonly UnlinkedTextRow[]>;

  /** The Market's ignored names, by name key. */
  ignored(market: MarketContext): Promise<ReadonlyMap<string, IgnoredNameRecord>>;

  /**
   * The closest active brand of each name key: a brand whose own name has the key (oldest first),
   * else one that answers to one of the spellings as an alias, apart from case. A key with
   * neither is left out.
   */
  closestBrands(
    market: MarketContext,
    groups: readonly { readonly nameKey: string; readonly spellings: readonly string[] }[],
  ): Promise<ReadonlyMap<string, BrandState>>;

  /**
   * The distinct spellings of the products of the Market that have a published revision, the
   * name key and no brand, at most `limit`, A to Z.
   */
  spellingsOf(market: MarketContext, nameKey: string, limit: number): Promise<readonly string[]>;

  /**
   * Links to `brandId` every product of the Market that has a published revision, the name key
   * and no brand yet (what a publish would now find through the brand's name or new aliases).
   * The number linked.
   */
  linkByKey(market: MarketContext, brandId: Id<'Brand'>, nameKey: string): Promise<number>;

  /**
   * Sets these names aside; a key already set aside is left as it was. The rows written, with
   * their ids (the audit names them).
   */
  ignore(
    market: MarketContext,
    names: readonly { readonly id: string; readonly nameKey: string; readonly name: string }[],
    input: { readonly accountId: Id<'Account'>; readonly now: Temporal.Instant },
  ): Promise<readonly { readonly id: string; readonly nameKey: string }[]>;

  /** Brings these names back to the Open view; the rows removed, with their ids. */
  unignore(
    market: MarketContext,
    nameKeys: readonly string[],
  ): Promise<readonly { readonly id: string; readonly nameKey: string }[]>;
}

export const UNLINKED_BRAND_NAMES_STORE = Symbol('UNLINKED_BRAND_NAMES_STORE');
