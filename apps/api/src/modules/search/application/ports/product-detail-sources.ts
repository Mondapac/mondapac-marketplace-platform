import type { CallContext, Id, Money, Temporal } from '@mondapac/shared-kernel';

/** One Variant of the published product, in position order. */
export interface DetailVariant {
  readonly variantId: Id<'Variant'>;
  readonly label: string | null;
  /** The photos the seller picked for this Variant from the product's photos, main photo first. */
  readonly imageIds: readonly Id<'ProductImage'>[];
  /** The option it takes on each variant type. */
  readonly axes: readonly DetailAxis[];
}

/** One axis of a Variant: which option of which variant type. */
export interface DetailAxis {
  readonly typeCode: string;
  readonly optionCode: string;
}

/** A variant type with its display settings (catalog's, copied); options in display order. */
export interface DetailVariantType {
  readonly code: string;
  readonly name: string;
  readonly displayStyle: 'buttons' | 'swatches' | 'dropdown';
  readonly options: readonly {
    readonly code: string;
    readonly label: string;
    /** `#RRGGBB`, or null. */
    readonly swatch: string | null;
  }[];
}

/** One value of a specification row (catalog's, copied): typed so the page formats it. */
export type DetailSpecificationValue =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'list'; readonly items: readonly string[] }
  | { readonly kind: 'number'; readonly value: string }
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'date'; readonly value: string }
  | { readonly kind: 'measure'; readonly value: string; readonly unitLabel: string };

/** The specifications of one family group, in catalog's order. */
export interface DetailSpecificationGroup {
  readonly groupCode: string;
  readonly specifications: readonly {
    readonly code: string;
    readonly name: string;
    readonly value: DetailSpecificationValue;
  }[];
}

/** The published content of a product, as catalog tells it; seller-entered text: escape it. */
export interface DetailProduct {
  readonly name: string;
  readonly shortDescription: string | null;
  readonly description: string | null;
  readonly categoryIds: readonly Id<'Category'>[];
  readonly variants: readonly DetailVariant[];
  /** The axes the Variants differ on, in catalog's order; empty when there is nothing to choose. */
  readonly variantTypes: readonly DetailVariantType[];
  /** The product's active brand (page slug and name), or null. */
  readonly brand: { readonly slug: string; readonly name: string } | null;
  /** The attribute values the product page lists, grouped; empty when none are shown. */
  readonly specifications: readonly DetailSpecificationGroup[];
}

/** One (Offer, Variant) a price or a stock state is asked for. */
export interface DetailKey {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
}

/** The map key of a {@link DetailKey}. */
export function detailKeyOf(key: DetailKey): string {
  return `${key.offerId}/${key.variantId}`;
}

/** The price a buyer pays now; `special` is set only while the price is a special. */
export interface DetailPrice {
  readonly price: Money;
  readonly taxInclusive: boolean;
  readonly special: { readonly endsAt: Temporal.Instant } | null;
  /** The regular price beside a special; null without one. A reference price only (was-price rule). */
  readonly regularPrice: Money | null;
}

/** The public stock state: never the exact count. `onlyLeft` is set for `low`. */
export interface DetailStock {
  readonly status: 'in-stock' | 'low' | 'out';
  readonly onlyLeft: number | null;
}

/** What a buyer sees of a seller. `minimumOrder` is absent when it cannot be told, null for none. */
export interface DetailSeller {
  readonly storeName: string | null;
  /** The URL slug of the seller's public page (`/s/<slug>`); absent when the store has none. */
  readonly storeSlug?: string;
  /** The published store's current logo (a ref, never a URL); absent when it has none. */
  readonly logo?: { readonly id: string; readonly width: number; readonly height: number };
  readonly minimumOrder?: Money | null;
}

/**
 * One certification badge of an Offer, as catalog's `offerBadges` answers it (built from a live
 * `evaluateClaims` decision there; search adds nothing and decides nothing). Display only.
 */
export interface DetailBadge {
  readonly typeCode: string;
  readonly typeName: string;
  /** The seal artwork key the type's registry entry names (`text`: a plain badge). Display only. */
  readonly artworkKey: string;
  readonly basis: 'SELLER' | 'MANUFACTURER';
  readonly sellerClaim: boolean;
  readonly issuerName: string | null;
  /** An ISO calendar date (`YYYY-MM-DD`), or null. */
  readonly validUntilLocalDate: string | null;
  readonly verifiedWithIssuer: boolean;
}

/**
 * Where the product page gets its facts: catalog's published product, pricing's buyer prices,
 * inventory's public stock state and sellers' public summaries. Each is called with the request's
 * context unchanged. A source that refused or failed is `null`: the caller fails closed. A product
 * that is not published is `{ product: null }`, not a failure.
 */
export interface ProductDetailSources {
  product(
    context: CallContext,
    productId: Id<'Product'>,
    locale: string,
    /** The language of the attribute names and values; absent: `locale`. */
    attributeLocale?: string,
  ): Promise<{ readonly product: DetailProduct | null } | null>;
  /** Keyed by {@link detailKeyOf}; a key without a price in force is absent. */
  prices(
    context: CallContext,
    keys: readonly DetailKey[],
  ): Promise<ReadonlyMap<string, DetailPrice> | null>;
  /** Keyed by {@link detailKeyOf}; a key inventory does not answer is absent. */
  availability(
    context: CallContext,
    keys: readonly DetailKey[],
  ): Promise<ReadonlyMap<string, DetailStock> | null>;
  sellers(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, DetailSeller> | null>;
  /**
   * The badges of the Offers (at most 20), asked live in this request. An Offer with none is
   * absent. A failure is `null`: the page then shows no badge (badges fail closed, the page does
   * not).
   */
  badges(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, readonly DetailBadge[]> | null>;
}

export const PRODUCT_DETAIL_SOURCES = Symbol('PRODUCT_DETAIL_SOURCES');
