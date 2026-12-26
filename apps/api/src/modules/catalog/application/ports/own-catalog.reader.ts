import type { Id, MarketContext, MeasureSettings, Temporal } from '@mondapac/shared-kernel';
import type { Offer, OfferStatus } from '../../domain/offer';
import type { Product, ProductScope, ProductStatus } from '../../domain/product';
import type { WorkingCopy } from '../../domain/working-copy';

/** The stored sell-unit row of an Offer as the seller sees it (V5): a variant with none sells. */
export interface OwnOfferSellUnitView {
  readonly variantId: string;
  readonly variantSku: string | null;
  readonly selling: boolean;
}

/** One page request: the last id of the previous page, and at most `limit` rows. */
export interface ListPage<K extends string> {
  readonly afterId: Id<K> | null;
  readonly limit: number;
}

export interface ProductLabel {
  readonly productId: Id<'Product'>;
  readonly productCode: string;
  readonly typeCode: string;
  /** PLATFORM or SELLER: only an Offer on a PLATFORM product can be deleted on its own. */
  readonly scope: ProductScope;
  readonly name: string | null;
  /**
   * The first clean photo of the published revision (by position), else null: the thumbnail of
   * the Offer lists. A PLATFORM product's photo is served by the public image route, a SELLER
   * product's by the seller's own image route.
   */
  readonly primaryImageId: Id<'ProductImage'> | null;
}

/** A SELLER product waiting for its pending revision to be reviewed (the review queue). */
export interface PendingRevisionRow {
  readonly productId: Id<'Product'>;
  /** The product version a decision must name. */
  readonly productVersion: number;
  readonly sellerId: Id<'Seller'>;
  readonly productCode: string;
  readonly typeCode: string;
  readonly revisionId: Id<'ProductRevision'>;
  readonly revisionNo: number;
  /** True while the product has never been published. */
  readonly firstPublication: boolean;
  readonly sensitiveReasons: readonly string[];
  readonly hasImages: boolean;
  /** The 14-digit GTINs of the pending revision's variants (V4), for the duplicate warning. */
  readonly variantGtins: readonly string[];
  readonly name: string | null;
  readonly submittedAt: Temporal.Instant;
}

/**
 * The review queue filters a product revision row can be read by (product version review B1). An
 * absent key does not filter. `hasImages` is the row's own: the pending revision lists a photo, in
 * any state (a taken-down photo counts, as on the row).
 */
/** What narrows the Offers of the review queue: one seller, and when they were submitted. */
/**
 * The text search of the review queue: rows whose product code or product name (in `locale`)
 * contains `text`, case-insensitively and as typed (LIKE wildcards are literal), or whose seller is
 * one of `sellerIds` (the stores whose name matched, resolved by `sellers` beforehand). The name is
 * the one the row shows: the pending revision's for a product revision, the published one for an
 * Offer.
 */
export interface QueueTextSearch {
  readonly text: string;
  readonly locale: string;
  readonly sellerIds: readonly Id<'Seller'>[];
}

export interface OfferQueueFilter {
  readonly sellerId?: Id<'Seller'>;
  /** Offers whose product's published revision names this platform category. */
  readonly categoryId?: Id<'Category'>;
  /** These Offers only (the resolved `reasons` filter); an empty list keeps none. */
  readonly offerIds?: readonly Id<'Offer'>[];
  readonly search?: QueueTextSearch;
  /** Submitted at or after this instant (inclusive). */
  readonly submittedFrom?: Temporal.Instant | null;
  /** Submitted before this instant (exclusive). */
  readonly submittedTo?: Temporal.Instant | null;
}

export interface RevisionQueueFilter {
  readonly sellerId?: Id<'Seller'>;
  readonly search?: QueueTextSearch;
  readonly firstPublication?: boolean;
  readonly hasImages?: boolean;
  /** Submitted at or after this instant (inclusive). */
  readonly submittedFrom?: Temporal.Instant | null;
  /** Submitted before this instant (exclusive). */
  readonly submittedTo?: Temporal.Instant | null;
}

/** One field of a product family as the product form shows it: names and option labels per locale. */
export interface ProductFormField {
  readonly code: string;
  readonly dataType: string;
  readonly localizable: boolean;
  readonly required: boolean;
  readonly isVariantOption: boolean;
  readonly bounds: { readonly maxLength?: number; readonly min?: number; readonly max?: number };
  /** A measure field only: dimension, offered unit codes, default unit and decimal places. */
  readonly measure?: MeasureSettings;
  readonly names: Readonly<Record<string, string>>;
  readonly options: readonly {
    readonly code: string;
    readonly labels: Readonly<Record<string, string>>;
  }[];
}

/** An active platform category a product may be filed under. */
export interface ProductFormCategory {
  readonly categoryId: string;
  readonly parentId: string | null;
  readonly names: Readonly<Record<string, string>>;
  /**
   * The tax category a new product in it starts with (ADR-0073 decision 8); null: the author must
   * choose.
   */
  readonly taxCategoryCode: string | null;
}

export interface ProductForm {
  readonly fields: readonly ProductFormField[];
  readonly categories: readonly ProductFormCategory[];
}

/** The seller's Offers per status; `deleted` is never counted. */
export interface OfferStatusCounts {
  readonly draft: number;
  readonly pendingFirstPublish: number;
  readonly changesNeeded: number;
  readonly published: number;
}

/** The sorts of the seller's Offer list; ties break on the id in the same direction. */
export const OWN_OFFER_SORTS = ['created', 'sku', 'status'] as const;
export type OwnOfferSort = (typeof OWN_OFFER_SORTS)[number];

/** The filters of the seller's Offer list; `statuses` is already narrowed by view and status. */
export interface OwnOffersFilter {
  /** The Offer statuses kept (never `deleted`); empty keeps nothing. */
  readonly statuses: readonly OfferStatus[];
  /** On sale (`listed`) or not; null keeps both. */
  readonly listed: boolean | null;
  /** Contained, case-insensitive text of the seller SKU, the product code or the product name. */
  readonly text: string | null;
  /** The locale the product name is searched in. */
  readonly locale: string;
  /** Only these Offers (the rows an export names); absent or null keeps all that match. */
  readonly offerIds?: readonly Id<'Offer'>[] | null;
  /** Only the Offers on these products; absent or null means all of them. */
  readonly productIds?: readonly Id<'Product'>[] | null;
}

/** The filters of the seller's product list; `statuses` is already narrowed by view and status. */
export interface OwnProductsFilter {
  /** A product matches when its status is any of these (none: no product matches). */
  readonly statuses: readonly ProductStatus[];
  /** True keeps only products with a pending revision (the In review view). */
  readonly inReview: boolean;
  /** True keeps paused products, false the ones not paused, null both. */
  readonly paused: boolean | null;
  readonly categoryId: Id<'Category'> | null;
  readonly typeCode: string | null;
  /** A case-insensitive part of the name (in `locale`) or of the product code; null for none. */
  readonly text: string | null;
  /** The Market's default locale: the language of the name and of the category name. */
  readonly locale: string;
  /** Keeps only these products (the rows a seller selected for an export); absent: no limit. */
  readonly productIds?: readonly Id<'Product'>[];
}

export const OWN_PRODUCT_SORTS = ['name', 'updated', 'created'] as const;
export type OwnProductSort = (typeof OWN_PRODUCT_SORTS)[number];
export type OwnSortDirection = 'asc' | 'desc';

/** One row of the seller's product list. */
export interface OwnProductRow {
  readonly productId: Id<'Product'>;
  readonly productCode: string;
  readonly typeCode: string;
  readonly status: ProductStatus;
  /**
   * The name the seller sees: the draft's in `locale` while the product has a working copy, else
   * the shown revision's; null when it has none. The list filters on this same value.
   */
  readonly name: string | null;
  /** The draft's name in `locale` alone (kept for the keyset list's field of the same name). */
  readonly draftName: string | null;
  /** The first photo that is not taken down (the draft's, else the shown revision's). */
  readonly primaryImageId: Id<'ProductImage'> | null;
  readonly categoryId: Id<'Category'> | null;
  readonly categoryName: string | null;
  /** The seller's own Offers on the product that are not deleted. */
  readonly offerCount: number;
  readonly pausedAt: Temporal.Instant | null;
  readonly hasPublishedRevision: boolean;
  readonly hasPendingRevision: boolean;
  readonly pendingSubmittedAt: Temporal.Instant | null;
  readonly lastChangedAt: Temporal.Instant;
  readonly createdAt: Temporal.Instant;
}

/** Products kept by a filter: per status (a status with none is absent) and in review. */
export interface OwnProductViewTotals {
  readonly byStatus: Readonly<Record<string, number>>;
  readonly inReview: number;
}

export type OwnProductsPageResult =
  | { readonly kind: 'rows'; readonly rows: readonly OwnProductRow[] }
  /** Sorting by name needs the matching products in memory (at most 500); a search this wide must narrow. */
  | { readonly kind: 'too-broad' };

export type OwnProductIdsResult =
  | { readonly kind: 'ids'; readonly ids: readonly Id<'Product'>[] }
  /** Sorting by name needs the matching products in memory (at most 500); a search this wide must narrow. */
  | { readonly kind: 'too-broad' };

/** The Offers on one product, deleted ones left out. */
export interface ProductOfferTotals {
  readonly sellerCount: number;
  readonly offerCount: number;
}

/**
 * The seller's own catalogue lists (catalog design 8.2, 9.2a): products and Offers of one seller,
 * newest first by id (UUID v7). The owner is in every statement, so another seller's row is never
 * read. Runs in the open (read-only) unit of the use case, through the Market-scoped client.
 */
export interface OwnCatalogReader {
  /** The seller's SELLER products except the discarded and withdrawn ones. */
  listProducts(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    page: ListPage<'Product'>,
  ): Promise<readonly Product[]>;

  /**
   * One page of the seller's SELLER products (never the discarded or withdrawn ones) that
   * `filter` keeps, `limit` rows after `offset` rows, in the given order (ties broken by id).
   */
  listProductPage(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: OwnProductsFilter,
    order: { readonly sort: OwnProductSort; readonly direction: OwnSortDirection },
    page: { readonly offset: number; readonly limit: number },
  ): Promise<OwnProductsPageResult>;

  /**
   * The ids of the seller's SELLER products (never the discarded or withdrawn ones) that `filter`
   * keeps, at most `limit`, in the given order (ties broken by id): the snapshot an export reads
   * its rows by. Name order over more matches than the page ceiling is `too-broad`.
   */
  listProductIds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: OwnProductsFilter,
    order: { readonly sort: OwnProductSort; readonly direction: OwnSortDirection },
    limit: number,
  ): Promise<OwnProductIdsResult>;

  /**
   * The rows of the given products (at most 100) of the seller, in the order of `productIds`,
   * whatever the list filter says now; an id that is no longer the seller's listed product is
   * absent.
   */
  listProductRowsByIds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    productIds: readonly Id<'Product'>[],
    locale: string,
  ): Promise<readonly OwnProductRow[]>;

  /**
   * How many of the seller's products `filter` keeps, per status, and how many of those have a
   * pending revision (two reads). `filter.inReview` is ignored: both answers are given.
   */
  countProductViews(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: OwnProductsFilter,
  ): Promise<OwnProductViewTotals>;

  /** The seller's Offers that are not deleted. */
  listOffers(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    page: ListPage<'Offer'>,
  ): Promise<readonly Offer[]>;

  /** One page of the seller's Offers that `filter` keeps, `limit` rows after `offset`. */
  listOfferPage(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: OwnOffersFilter,
    order: { readonly sort: OwnOfferSort; readonly direction: OwnSortDirection },
    page: { readonly offset: number; readonly limit: number },
  ): Promise<readonly Offer[]>;

  /**
   * The ids of the Offers `filter` keeps, in `order` (ties on the id), at most `limit`: the
   * snapshot an export reads its rows by.
   */
  listOfferIds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: OwnOffersFilter,
    order: { readonly sort: OwnOfferSort; readonly direction: OwnSortDirection },
    limit: number,
  ): Promise<readonly Id<'Offer'>[]>;

  /** The seller's own Offers of these ids that are not deleted, in the order of `ids`. */
  listOffersByIds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    ids: readonly Id<'Offer'>[],
  ): Promise<readonly Offer[]>;

  /**
   * The Offers `filter` keeps, per status (one grouped count); `filter.statuses` is ignored and
   * every status but `deleted` is counted, so each tab shows its own number.
   */
  countOffersByStatus(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: OwnOffersFilter,
  ): Promise<OfferStatusCounts>;

  /** How many of the seller's Offers are in each status, deleted ones left out (one count). */
  offerStatusCounts(market: MarketContext, sellerId: Id<'Seller'>): Promise<OfferStatusCounts>;

  /**
   * How many Offers (not deleted) stand on one product and how many sellers hold them, every
   * seller counted (the admin product form's "Sellers selling it"). Market-scoped.
   */
  offerTotalsOfProduct(
    market: MarketContext,
    productId: Id<'Product'>,
  ): Promise<ProductOfferTotals>;

  /**
   * How many Offers of the Market wait for their first publication (the review queue), of one
   * seller when `filter.sellerId` is given.
   */
  pendingReviewCount(market: MarketContext, filter?: OfferQueueFilter): Promise<number>;

  /**
   * The sellers with a row in the review queue (the seller filter's options), whatever the other
   * filters: of Offers waiting for their first publication when `offers`, of SELLER products with a
   * pending revision when `revisions`. Distinct, by id, at most `limit`.
   */
  pendingQueueSellerIds(
    market: MarketContext,
    kinds: { readonly offers: boolean; readonly revisions: boolean },
    limit: number,
  ): Promise<readonly Id<'Seller'>[]>;

  /** How many SELLER products hold a pending revision (the review queue) that `filter` keeps. */
  pendingRevisionCount(market: MarketContext, filter?: RevisionQueueFilter): Promise<number>;

  /**
   * The submit instant and id of the row at `rank` (from 1) of the review queue, oldest submit
   * first, then by id: the Offers `offers` keeps and the products `revisions` keeps in one order
   * (null leaves a kind out). `fromEnd` counts the rank from the newest row. Null when the queue
   * is shorter. With both kinds up to `rank` positions of each are read, so a caller counts from
   * the nearer end; the full rows of a page are then read after this place only.
   */
  pendingQueuePositionAt(
    market: MarketContext,
    filters: {
      readonly offers: OfferQueueFilter | null;
      readonly revisions: RevisionQueueFilter | null;
    },
    rank: number,
    fromEnd: boolean,
  ): Promise<{ readonly submittedAt: Temporal.Instant; readonly id: string } | null>;

  /**
   * SELLER products with a pending revision that `filter` keeps, oldest submit first (then by
   * product id), at most `limit` after `after` (the submit instant and product id of the last row
   * of the previous page; null for the first). The name is the pending revision's, in `locale`,
   * else null.
   */
  listPendingRevisions(
    market: MarketContext,
    page: {
      readonly after: { readonly submittedAt: Temporal.Instant; readonly id: string } | null;
      readonly limit: number;
    },
    locale: string,
    filter?: RevisionQueueFilter,
  ): Promise<readonly PendingRevisionRow[]>;

  /**
   * The code, type and published name (in `locale`, else null) of the given products of any
   * scope: the label an Offer row shows for its product. At most 100 ids; unknown ids are absent.
   */
  productLabels(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
    locale: string,
  ): Promise<readonly ProductLabel[]>;

  /**
   * The stored sell-unit rows of one Offer (V5, design 2.4): the variant SKU and the selling
   * switch of the variants that have a row. A variant with no row sells and has no SKU.
   */
  sellUnitsOf(
    market: MarketContext,
    offerId: Id<'Offer'>,
  ): Promise<readonly OwnOfferSellUnitView[]>;

  /**
   * What the product form needs to be drawn: the fields of the family (published revisions, active
   * options only, in family order) and the active platform categories. Fields of a family that is
   * missing or archived: an empty list.
   */
  productForm(market: MarketContext, familyCode: string): Promise<ProductForm>;

  /**
   * The active platform categories a product may be filed under: the `categories` of
   * {@link productForm}, which does not depend on the family. The product form options read it
   * before any product exists.
   */
  productCategories(market: MarketContext): Promise<readonly ProductFormCategory[]>;

  /** The working copies of the given products (at most 100 ids), in no order. */
  findWorkingCopies(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<readonly WorkingCopy[]>;
}

export const OWN_CATALOG_READER = Symbol('OWN_CATALOG_READER');
