import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { Brand, BrandState } from '../../domain/brand';
import type { BrandTextRecord } from './brand.reader';

/**
 * The store of brands, their aliases and the merge queue (catalog brand package). Every method
 * runs in the open unit of the use case. Brands are shared by every Market, but the guarded client
 * still opens its unit for one Market, so each method takes the unit's `market`; no brand row is
 * ever read or written by Market.
 */
export interface BrandRepository {
  /** Inserts a brand built by `Brand.create`. `brand.slug-taken` when the slug exists. */
  add(market: MarketContext, brand: Brand): Promise<'brand.slug-taken' | null>;

  findById(market: MarketContext, id: Id<'Brand'>): Promise<Brand | null>;

  findBySlug(market: MarketContext, slug: string): Promise<Brand | null>;

  /**
   * Writes a changed brand under the version it was read at. Throws `StaleAggregateError` when
   * the row changed since. `brand.slug-taken` when a draft's new slug exists.
   */
  save(market: MarketContext, brand: Brand): Promise<'brand.slug-taken' | null>;

  /** Whether a brand already uses this slug, whatever its status. */
  slugTaken(market: MarketContext, slug: string): Promise<boolean>;

  /**
   * Brands that are not archived and look like a new name: the same name key, or an alias that
   * is the name apart from case. At most `limit`, oldest first. The near-duplicate check.
   */
  similarTo(
    market: MarketContext,
    input: { readonly name: string; readonly nameKey: string; readonly limit: number },
  ): Promise<readonly BrandState[]>;

  /**
   * Brands that are not archived and answer to this spelling, as their name or as an alias,
   * apart from case. At most `limit`, oldest first.
   */
  spellingOwners(
    market: MarketContext,
    spelling: string,
    limit: number,
  ): Promise<readonly BrandState[]>;

  aliasesOf(market: MarketContext, brandId: Id<'Brand'>): Promise<readonly string[]>;

  /** The translations of a brand's short description, by language code. */
  textsOf(market: MarketContext, brandId: Id<'Brand'>): Promise<readonly BrandTextRecord[]>;

  /** Writes one translation, new or in place of the stored one of its language. */
  saveText(market: MarketContext, brandId: Id<'Brand'>, text: BrandTextRecord): Promise<void>;

  /** Removes the translations of these languages. */
  removeTexts(
    market: MarketContext,
    brandId: Id<'Brand'>,
    locales: readonly string[],
  ): Promise<void>;

  /** The proposals of one seller that wait for a decision. */
  openProposalCount(market: MarketContext, sellerId: Id<'Seller'>): Promise<number>;

  /**
   * Records `aliases` for `brandId`; a spelling that already exists (case-insensitive) is left
   * alone. Returns the spellings that were new.
   */
  addAliases(
    market: MarketContext,
    brandId: Id<'Brand'>,
    aliases: readonly string[],
    now: Temporal.Instant,
  ): Promise<readonly string[]>;

  /**
   * Brands other than `except` that hold this spelling apart from case: as an alias (a spelling
   * belongs to one brand only) or as the name of a brand that is not archived. The spellings an
   * archive set aside are held by nobody. At most `limit`, oldest first. The conflict check of the
   * alias editor, of Restore and of a merge's Undo.
   */
  spellingHolders(
    market: MarketContext,
    spelling: string,
    except: Id<'Brand'>,
    limit: number,
  ): Promise<readonly BrandState[]>;

  /** Removes these stored spellings of `brandId` (exact text, as `aliasesOf` gave them). */
  removeAliases(
    market: MarketContext,
    brandId: Id<'Brand'>,
    aliases: readonly string[],
  ): Promise<number>;

  /**
   * Links to `brandId` the products of this Market that have a published revision, no brand yet,
   * and a published `brand` text that is one of `spellings` apart from case and spaces (what the
   * publish resolver would now find through the new aliases). At most `limit` products are
   * linked in one call; `more` says some were left for a later save or publish. `ids` are the
   * products linked (a proposal merge records them for its Undo).
   */
  linkUnbranded(
    market: MarketContext,
    brandId: Id<'Brand'>,
    spellings: readonly string[],
    limit: number,
  ): Promise<{ readonly linked: number; readonly more: boolean; readonly ids: readonly string[] }>;

  /**
   * This Market's products with a published revision and no brand whose brand text may be one of
   * `spellings`: each text as typed, with its products. The caller matches the texts exactly
   * (`sameBrandSpelling`): these are the products {@link linkUnbranded} would link.
   */
  unbrandedTexts(
    market: MarketContext,
    spellings: readonly string[],
  ): Promise<readonly { readonly text: string; readonly count: number }[]>;

  /**
   * Sets the aliases of a brand aside because it was archived without a merge (brands upgrade PR
   * 2.3): they stop resolving and other brands may take them. The number set aside. Throws
   * `StaleAggregateError` when another change took one of them meanwhile.
   */
  setAliasesAside(
    market: MarketContext,
    brandId: Id<'Brand'>,
    now: Temporal.Instant,
  ): Promise<number>;

  /** The spellings an archive set aside for this brand, A to Z. */
  asideAliasesOf(market: MarketContext, brandId: Id<'Brand'>): Promise<readonly string[]>;

  /**
   * Makes spellings that were set aside for `from` live aliases of `to` again: all of them, or
   * only `only` (exact text). `taken` are those another brand took between the caller's check and
   * the insert; the caller then keeps nothing.
   */
  takeAsideAliases(
    market: MarketContext,
    input: {
      readonly from: Id<'Brand'>;
      readonly to: Id<'Brand'>;
      readonly only?: readonly string[];
    },
  ): Promise<{ readonly moved: number; readonly taken: number }>;

  /** Forgets these set-aside spellings of `brandId` (exact text); the number removed. */
  dropAsideAliases(
    market: MarketContext,
    brandId: Id<'Brand'>,
    aliases: readonly string[],
  ): Promise<number>;

  /**
   * Leaves at most `limit` of this Market's products of a brand without a brand (`brand_id` null);
   * their brand text stays, so the published ones show under Unlinked names. In pages, in the open
   * unit. The number of products.
   */
  unlinkProducts(market: MarketContext, brandId: Id<'Brand'>, limit: number): Promise<number>;

  /**
   * Unlinks at most `limit` of this Market's products that point at a brand archived without a
   * merge. The number unlinked; fewer than `limit` means none is left.
   */
  releaseArchivedProducts(market: MarketContext, limit: number): Promise<number>;

  /**
   * This Market's published products with no brand whose brand text has one of these name keys, and
   * how many of the keys they use: what waits under Unlinked names for a brand that came back.
   */
  unlinkedByKeys(
    market: MarketContext,
    nameKeys: readonly string[],
  ): Promise<{ readonly products: number; readonly names: number }>;

  /** Re-points the aliases of `from` to `to`. */
  moveAliases(market: MarketContext, from: Id<'Brand'>, to: Id<'Brand'>): Promise<void>;

  /** Re-points the products of this Market from one brand to another; the number moved. */
  moveProducts(market: MarketContext, from: Id<'Brand'>, to: Id<'Brand'>): Promise<number>;

  /**
   * After a merge: the queue rows of the merged `sources` are resolved as `merged`, and so is the
   * target's own row when no other open row shares its group.
   */
  resolveMerged(
    market: MarketContext,
    input: {
      readonly sources: readonly Id<'Brand'>[];
      readonly target: Id<'Brand'>;
      readonly accountId: Id<'Account'>;
      readonly now: Temporal.Instant;
    },
  ): Promise<void>;

  /** Resolves every open row of a group as `kept-separate`; the brands of the rows resolved. */
  dismissGroup(
    market: MarketContext,
    input: {
      readonly groupKey: string;
      readonly accountId: Id<'Account'>;
      readonly now: Temporal.Instant;
    },
  ): Promise<readonly Id<'Brand'>[]>;
}

export const BRAND_REPOSITORY = Symbol('BRAND_REPOSITORY');
