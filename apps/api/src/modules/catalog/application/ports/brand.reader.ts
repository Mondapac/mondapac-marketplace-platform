import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { BrandState, BrandStatus } from '../../domain/brand';
import type { BrandSpellings } from '../../domain/brand-similarity';

/** Which languages a brand has a translation in, and the source text each was made from. */
export interface BrandTextMark {
  readonly locale: string;
  readonly sourceFingerprint: string;
}

/** A stored translation of a brand's short description (brands upgrade PR 3.1). */
export interface BrandTextRecord extends BrandTextMark {
  readonly summary: string;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: Id<'Account'>;
}

/** A brand with its aliases and the number of this Market's products that point at it. */
export interface BrandDetailRecord {
  readonly brand: BrandState;
  readonly aliases: readonly string[];
  /** The spellings an archive set aside for a Restore, A to Z (brands upgrade PR 2.3). */
  readonly archivedAliases: readonly string[];
  /** The translations of the short description, by language code. */
  readonly texts: readonly BrandTextRecord[];
  /** Products of the request's Market with this brand, whatever their status. */
  readonly productCount: number;
}

/** The cursor read, filtered as a page read is. */
export interface BrandListQuery extends BrandPageFilter {
  readonly afterId: Id<'Brand'> | null;
  readonly limit: number;
}

export const BRAND_SORTS = ['name', 'status', 'created', 'updated', 'products'] as const;
export type BrandSort = (typeof BRAND_SORTS)[number];

/** The filter shared by a page read and its count. */
export interface BrandPageFilter {
  /** Only these brands (a lookup of ids the caller already holds); left out for any brand. */
  readonly ids?: readonly Id<'Brand'>[] | null;
  readonly status: BrandStatus | null;
  /** Matches the name, the slug or an alias; case-insensitive. */
  readonly search: string | null;
  /** ISO 3166-1 alpha-2, uppercase; exact match. */
  readonly originCountry: string | null;
  /** Created at or after (inclusive). */
  readonly createdFrom: Temporal.Instant | null;
  /** Created before (exclusive). */
  readonly createdTo: Temporal.Instant | null;
  /** Only brands without a logo image. */
  readonly onlyWithoutLogo: boolean;
  /** Only brands with no published product in the request's Market. */
  readonly onlyWithoutProducts: boolean;
  /** Only brands a seller proposed. */
  readonly onlyProposedBySellers: boolean;
  /** Only brands with no short description in this language, the source language included. */
  readonly missingLocale: string | null;
}

/** What the brand list shows beside a brand: counts in the request's Market, and its aliases. */
export interface BrandRowStats {
  /** Published products of the Market with this brand. */
  readonly productCount: number;
  /** Distinct sellers who own those published products. */
  readonly sellerCount: number;
  readonly aliasCount: number;
}

/** One page of the numbered read: `offset` rows are skipped; ties end on the id. */
export interface BrandPageQuery extends BrandPageFilter {
  readonly sort: BrandSort;
  readonly direction: 'asc' | 'desc';
  readonly offset: number;
  readonly limit: number;
}

export interface BrandListPage {
  readonly items: readonly BrandState[];
  /** The `afterId` of the next page; null on the last page. */
  readonly nextAfterId: Id<'Brand'> | null;
}

export interface MergeQueueRecord {
  readonly groupKey: string;
  readonly brands: readonly {
    readonly brand: BrandState;
    readonly productCount: number;
  }[];
}

/** An active brand as the public pages show it, with its live product count in the Market. */
export interface PublicBrandRecord {
  readonly brand: BrandState;
  /** Every stored translation, by language code; the caller decides which languages are public. */
  readonly texts: readonly Pick<BrandTextRecord, 'locale' | 'summary'>[];
  readonly liveProductCount: number;
}

/**
 * The reads of the brand package (catalog brand package), all in a read-only unit. The public
 * reads see active brands only. A product counts as live in a Market when it is published there
 * and has at least one listed (on-sale) Offer, the rule the storefront reads apply to Offers.
 */
export interface BrandReader {
  list(market: MarketContext, query: BrandListQuery): Promise<BrandListPage>;

  /** A page of the numbered read (`offset`, `limit` rows; the caller asks for one extra to see a next page). */
  page(market: MarketContext, query: BrandPageQuery): Promise<readonly BrandState[]>;

  /** The row stats of these brands; a brand with no product, seller or alias gets zeros. */
  rowStats(
    market: MarketContext,
    ids: readonly Id<'Brand'>[],
  ): Promise<ReadonlyMap<Id<'Brand'>, BrandRowStats>>;

  /** The translations of these brands, without their text; a brand with none is absent. */
  textMarks(
    market: MarketContext,
    ids: readonly Id<'Brand'>[],
  ): Promise<ReadonlyMap<Id<'Brand'>, readonly BrandTextMark[]>>;

  /** The brands matching the filter, over all pages. */
  count(market: MarketContext, filter: BrandPageFilter): Promise<number>;

  /**
   * The brands with these ids, any status, in no particular order; an unknown id is left out.
   * It returns every status, draft seller proposals included, so it must not back a seller-facing read.
   */
  byIds(market: MarketContext, ids: readonly Id<'Brand'>[]): Promise<readonly BrandState[]>;

  /**
   * The active brands with the spellings that resolve to them, at most `limit`, the oldest first:
   * what a proposal is compared with (brands upgrade PR 4.1). One read however many proposals.
   */
  activeSpellings(market: MarketContext, limit: number): Promise<readonly BrandSpellings[]>;

  detail(market: MarketContext, id: Id<'Brand'>): Promise<BrandDetailRecord | null>;

  /** This Market's published products of the brand by the brand text they typed. */
  linkedTexts(
    market: MarketContext,
    id: Id<'Brand'>,
  ): Promise<readonly { readonly text: string; readonly count: number }[]>;

  /**
   * The rows of Unlinked names (view Open) of this Market with one of these name keys: each text as
   * typed, with its published products. Names an admin ignored are left out.
   */
  openUnlinkedTexts(
    market: MarketContext,
    nameKeys: readonly string[],
  ): Promise<
    readonly { readonly nameKey: string; readonly text: string; readonly count: number }[]
  >;

  /** Open merge-queue groups, oldest first, at most `limit`. */
  mergeQueue(market: MarketContext, limit: number): Promise<readonly MergeQueueRecord[]>;

  /** The active brand with this slug, with its live product count; null for any other status. */
  publicBySlug(market: MarketContext, slug: string): Promise<PublicBrandRecord | null>;

  /**
   * The brand with this slug that a merge archived (`mergedIntoId` set); null for any other. It
   * names brands that were never public too, so the caller decides what a visitor may learn.
   */
  mergedBySlug(market: MarketContext, slug: string): Promise<BrandState | null>;

  /**
   * The ids of the live products (the rule of {@link PublicBrandRecord}) of the active brand with
   * this slug in this Market, at most `limit`, by product id; empty for an unknown, draft or
   * archived slug.
   */
  liveProductIds(
    market: MarketContext,
    slug: string,
    limit: number,
  ): Promise<readonly Id<'Product'>[]>;

  /** Like {@link liveProductIds}, for the active brand with this id (a showcase names brands by id). */
  liveProductIdsById(
    market: MarketContext,
    brandId: Id<'Brand'>,
    limit: number,
  ): Promise<readonly Id<'Product'>[]>;

  /**
   * The active brands among these ids that have at least one live product in this Market (a
   * showcase's brand tiles), in no particular order; any other id is absent.
   */
  liveBrandsByIds(
    market: MarketContext,
    ids: readonly Id<'Brand'>[],
  ): Promise<readonly BrandState[]>;

  /**
   * The brand of each of these products that is live in this Market and names an ACTIVE brand (a
   * best-selling brands showcase); any other product is absent.
   */
  brandIdsOfLiveProducts(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<ReadonlyMap<Id<'Product'>, Id<'Brand'>>>;

  /** Every active brand, at most `limit`, in no particular order. */
  publicActive(market: MarketContext, limit: number): Promise<readonly BrandState[]>;

  /** Whether the seller owns at least one product marked as their own brand. */
  sellerHasOwnBrandProduct(market: MarketContext, sellerId: Id<'Seller'>): Promise<boolean>;

  /**
   * The brands this seller proposed, any status, newest first, at most `limit` (brands v2 phase 4:
   * the seller's own proposals beside the Brand field). Never another seller's.
   */
  proposalsBy(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly BrandState[]>;
}

export const BRAND_READER = Symbol('BRAND_READER');
