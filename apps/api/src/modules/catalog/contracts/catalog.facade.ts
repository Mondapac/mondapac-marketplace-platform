import type {
  CallContext,
  DangerousGoodsClass,
  Id,
  NetQuantity,
  Result,
  StorageTemperature,
  Temporal,
  TimeSpan,
} from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** At most this many keys per batch call; a larger call is refused whole (catalog design 9.1, L7). */
export const MAX_FACADE_BATCH = 200;

export type OfferStatus =
  'draft' | 'pending-first-publish' | 'changes-needed' | 'published' | 'deleted';

export type SellUnitState = 'proposed' | 'published';

/** One variant that may carry a price or stock (catalog design 9.1; M-1). */
export interface SellUnit {
  readonly variantId: Id<'Variant'>;
  readonly state: SellUnitState;
  /**
   * The seller's reversible switch for this sell unit (variants V5). `false` takes the unit off
   * sale (cart, search, product page) without retiring the variant; pricing and inventory may
   * still hold a price and stock for it. A unit with no stored switch sells.
   */
  readonly selling: boolean;
  /** The seller's optional SKU for this sell unit, or null. */
  readonly variantSku: string | null;
}

/**
 * What `pricing` and `inventory` may know of one Offer. Ids, codes and flags only: no price, no
 * stock number, no Cost and no "sellable now" (AC 6). A `deleted` Offer is present with
 * `status: 'deleted'` and no sell units.
 */
export interface OfferSellUnits {
  readonly sellerId: Id<'Seller'>;
  readonly productId: Id<'Product'>;
  readonly status: OfferStatus;
  readonly listed: boolean;
  readonly sellUnits: readonly SellUnit[];
}

/**
 * Per distinct requested Offer id found in the context's Market. An unknown id and an id of
 * another Market are byte-identical: both are **absent** from the map. Callers treat absent as
 * not sellable (pricing P-1, cart K-1).
 */
export type OfferSellUnitsMap = ReadonlyMap<Id<'Offer'>, OfferSellUnits>;

/** One (Offer, Variant) a caller wants a display label for. */
export interface SellUnitKey {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
}

/**
 * What `sellUnitLabels` gives per key: the PUBLISHED product name and the PUBLISHED label of the
 * Variant, both seller-entered text (escape it). `variantLabel` is null when the published
 * revision has no label for that Variant (a draft label is never used).
 */
export interface SellUnitLabel {
  readonly productName: string;
  readonly variantLabel: string | null;
  /**
   * The product's primary category in the PUBLISHED revision (else its first by position), or
   * null when the revision has none. For a picture only: never a decision.
   */
  readonly categoryId: Id<'Category'> | null;
  /** The product, so a caller can build the photo address; the product is published. */
  readonly productId: Id<'Product'>;
  /**
   * The first photo of the PUBLISHED revision, only while it is clean (the one the storefront
   * shows), else null. Served by the public image route for `productId`. For a picture only.
   */
  readonly primaryImageId: Id<'ProductImage'> | null;
}

/** The answer of `sellUnitLabels`, keyed by {@link sellUnitKey}. */
export type SellUnitLabelsMap = ReadonlyMap<string, SellUnitLabel>;

/** The map key of one (Offer, Variant). */
export function sellUnitKey(key: SellUnitKey): string {
  return `${key.offerId}:${key.variantId}`;
}

/** The certification badge copied from certification's decision (CD 4.5); display only. */
export interface OfferListingBadge {
  readonly typeCode: string;
  readonly typeRevisionId: Id;
  readonly basis: 'SELLER' | 'MANUFACTURER';
  readonly sellerClaim: boolean;
  readonly issuer: { readonly id: Id; readonly displayName: string } | null;
  /** An ISO calendar date in `validUntilZone`, or null. */
  readonly validUntilLocalDate: string | null;
  readonly validUntilZone: string | null;
  readonly verifiedWithIssuer: boolean;
  readonly reviewedByPlatform: true;
}

/**
 * One certification tag of a listed Offer (catalog design 9.1), answered to the `system` caller
 * only: `active`, `rechecking` and `suspended` tags with status and basis. `badge` is present
 * only on an `active` tag whose copy is valid at the read (slice 12: catalog consumes the
 * certification revoke and expiry events, and settles them within the fan-out job's run); an
 * `anonymous` caller receives no tags (Hassan, certification revoke review, L-1). Never permission
 * to claim anything: `ordering` asks `evaluateClaims` itself (AC 14).
 */
export interface OfferListingTag {
  readonly typeCode: string;
  readonly status: 'active' | 'rechecking' | 'suspended';
  readonly basis: 'SELLER' | 'MANUFACTURER' | null;
  readonly badge: OfferListingBadge | null;
}

/**
 * What `offerListings` gives per (Offer, Variant): published state only. `listed` is catalog's own
 * state (published, product published, no off-sale cause; 4.4); `variantBelongs` says the variant
 * is a published variant of the product's published revision. Names and labels are the published
 * revision's, in the asked locale with the INTL-13 fallback (the Market's default locale, then any);
 * seller-entered text: escape it. `primaryImageId` is the first clean image of the published
 * revision (a URL is built by code). Advisory only (ADR-0025 d1): never permission to buy.
 */
export interface OfferListing {
  readonly sellerId: Id<'Seller'>;
  readonly productId: Id<'Product'>;
  readonly publishedRevisionId: Id<'ProductRevision'>;
  readonly listed: boolean;
  readonly variantBelongs: boolean;
  readonly productName: string | null;
  readonly variantLabel: string | null;
  /** The variant's number within its product, or null when it is not in the published revision. */
  readonly variantNo: number | null;
  /** `{productCode}-{nn}`, or null as `variantNo`. */
  readonly variantCode: string | null;
  readonly axes: readonly VariantAxisValue[];
  /** The seller's switch for this sell unit (V5); `false` means off sale. */
  readonly selling: boolean;
  /** The seller's optional SKU for this sell unit, or null. */
  readonly variantSku: string | null;
  /**
   * The SKU for an export or an invoice line: the variant SKU, else `{sellerSku}-{variantNo}`;
   * null as `variantNo`.
   */
  readonly displaySku: string | null;
  readonly primaryImageId: Id | null;
  /** The primary category of the published revision (else the first), or null; picture only. */
  readonly categoryId: Id<'Category'> | null;
  readonly tags: readonly OfferListingTag[];
}

/** The answer of `onSaleSpans`, keyed by {@link sellUnitKey}. */
export type OnSaleSpansMap = ReadonlyMap<string, readonly TimeSpan[]>;

/** The answer of `offerListings`, keyed by {@link sellUnitKey}. */
export type OfferListingsMap = ReadonlyMap<string, OfferListing>;

/** At most this many distinct Offers per `offerBadges` call; above it the call is refused whole. */
export const MAX_BADGE_OFFERS = 20;

/**
 * One certification badge a buyer may see on an Offer (`offerBadges`). An allow-listed copy of
 * certification's live decision (field by field), never the decision itself: no certificate,
 * version or revision id, no certificate number, holder, document, file link, reviewer, scope
 * text or policy id. `typeName` is the type's name in the Market's default locale. The text
 * fields come from certification's registries: escape them.
 */
export interface OfferBadge {
  readonly typeCode: string;
  readonly typeName: string;
  /**
   * The badge artwork key the type's published revision names (`text`: the name as a plain
   * badge). Display only: the storefront draws the seal by it, so a new type gets its seal from
   * the admin registry, not from code.
   */
  readonly artworkKey: string;
  readonly basis: 'SELLER' | 'MANUFACTURER';
  /** True when the claim is the seller's own declaration (not a third party's certificate). */
  readonly sellerClaim: boolean;
  readonly issuerName: string | null;
  /** An ISO calendar date (`YYYY-MM-DD`) in the certificate's zone, or null. */
  readonly validUntilLocalDate: string | null;
  readonly verifiedWithIssuer: boolean;
}

/**
 * The answer of `offerBadges`: per Offer that carries at least one badge, its badges in type-code
 * order. An Offer with no badge, an unknown Offer, another Market's and a failure are all absent.
 */
export type OfferBadgesMap = ReadonlyMap<Id<'Offer'>, readonly OfferBadge[]>;

/** One axis of a variant: the attribute, the option chosen and its label in the asked locale. */
export interface VariantAxisValue {
  readonly attributeCode: string;
  readonly optionCode: string;
  readonly label: string;
}

/**
 * One variant type (axis) of a published product with the display settings an admin gave it
 * (variants V6): how the buyer picker shows the options and in which order.
 */
export interface PublishedVariantType {
  /** The attribute code; the `attributeCode` of {@link VariantAxisValue}. */
  readonly code: string;
  /** The attribute's name in the asked locale, else the fallback, else its code. */
  readonly name: string;
  readonly displayStyle: 'buttons' | 'swatches' | 'dropdown';
  /**
   * The options the product's published Variants use, ALREADY in the order buyers see them.
   * `swatch` is `#RRGGBB` for the `swatches` style, null for an option without a colour and for
   * every other style.
   */
  readonly options: readonly {
    readonly code: string;
    readonly label: string;
    readonly swatch: string | null;
  }[];
}

/** One Variant of a published product, as a buyer sees it. */
export interface PublishedProductVariant {
  readonly variantId: Id<'Variant'>;
  readonly position: number;
  /** The automatic label in the asked locale (built from the option labels), or null. */
  readonly label: string | null;
  /** The number within the product (1, 2, 3 ...), never reused. */
  readonly variantNo: number;
  /** `{productCode}-{nn}`, e.g. MP-004127-02; read-only. */
  readonly variantCode: string;
  /** The option chosen on each axis, with its label in the asked locale. */
  readonly axes: readonly VariantAxisValue[];
  /** The GTIN as 14 digits, or null (variants V4). */
  readonly gtin: string | null;
  /**
   * The photos this variant picked from the product gallery, in order; the first is its primary.
   * Empty means the product's own photos. Ids only: `publishedProductImages` gives the renditions,
   * and a photo that is no longer clean is simply absent there.
   */
  readonly imageIds: readonly Id<'ProductImage'>[];
  /** What a carrier reads of this variant; a null value takes the product's own (V4). */
  readonly shipping: VariantShipping;
  /**
   * How much product the pack holds (core group phase 2), e.g. `{ amount: 500, unit: 'g' }`; null
   * when the seller gave none. Product data only for now: a unit price built from it waits for a
   * lawyer's check of the Unit Pricing Code (future item unit-price-from-net-quantity).
   */
  readonly netQuantity: NetQuantity | null;
}

/** Shipping weight (grams) and box (millimetres) of one variant; null = the product's value. */
export interface VariantShipping {
  readonly weightGrams: number | null;
  readonly lengthMm: number | null;
  readonly widthMm: number | null;
  readonly heightMm: number | null;
}

/**
 * One value of a specification row, typed so the page formats it (digits, Yes/No, dates): text and
 * list entries are in the asked locale (select labels, English fallback); a number is a decimal
 * string in the attribute's own digits; a date is `YYYY-MM-DD`; a measure is a decimal string in
 * the unit the seller chose, with that unit's label in the asked locale (English fallback).
 */
export type PublishedSpecificationValue =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'list'; readonly items: readonly string[] }
  | { readonly kind: 'number'; readonly value: string }
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'date'; readonly value: string }
  | { readonly kind: 'measure'; readonly value: string; readonly unitLabel: string };

/** One attribute of a published product that its page lists. */
export interface PublishedSpecification {
  readonly code: string;
  /** The attribute's name in the asked locale, else the fallback. */
  readonly name: string;
  readonly value: PublishedSpecificationValue;
}

/** The specifications of one family group, in the family's order; never empty. */
export interface PublishedSpecificationGroup {
  readonly groupCode: string;
  readonly specifications: readonly PublishedSpecification[];
}

/**
 * What `publishedProduct` gives: the content of a product's published revision. Texts are in the
 * asked locale with the INTL-13 fallback; seller-entered text: escape it. `categoryIds` are in the
 * revision's order and `variants` in position order, published Variants only.
 */
export interface PublishedProduct {
  readonly productId: Id<'Product'>;
  readonly publishedRevisionId: Id<'ProductRevision'>;
  readonly name: string;
  readonly shortDescription: string | null;
  readonly description: string | null;
  readonly categoryIds: readonly Id<'Category'>[];
  readonly variants: readonly PublishedProductVariant[];
  /**
   * The axes the published Variants differ on, in the feature set's order, with their display
   * settings; empty for a product with fewer than two published Variants (nothing to choose).
   */
  readonly variantTypes: readonly PublishedVariantType[];
  /** The product's ACTIVE brand (its public page slug and name), or null: none, or not active. */
  readonly brand: { readonly slug: string; readonly name: string } | null;
  /**
   * The published revision's attribute values for the product page: grouped by the revision's
   * family groups and ordered as the family orders them. Only attributes that are not drafts and
   * whose published definition shows them on the product page (`show_on_product_page`), with a
   * value; the brand (shown as the brand link), long texts (shown as the description) and variant
   * options (shown as Variant labels) are left out. Names and option labels are in the asked
   * locale, English fallback; seller-entered text: escape it.
   */
  readonly specifications: readonly PublishedSpecificationGroup[];
}

/** The most product ids {@link CatalogFacade.brandProductIds} returns. */
export const MAX_BRAND_PRODUCT_IDS = 1000;

/** The live products of a brand: ids only, by product id, cut at {@link MAX_BRAND_PRODUCT_IDS}. */
export interface BrandProductIds {
  readonly productIds: readonly Id<'Product'>[];
  /** True when the brand has more live products than the answer lists. */
  readonly truncated: boolean;
}

/** The most brand ids one {@link CatalogFacade.showcaseBrands} `cards` call takes. */
export const MAX_SHOWCASE_BRAND_CARDS = 24;
/** The most product ids one {@link CatalogFacade.showcaseBrands} `product-brands` call takes. */
export const MAX_SHOWCASE_BRAND_PRODUCTS = 200;

/** The most brand ids one {@link CatalogFacade.showcaseBrands} `names` call takes. */
export const MAX_BRAND_NAMES = 100;

/** A brand tile of a storefront showcase: what a buyer sees of an active brand. */
export interface ShowcaseBrandCard {
  readonly id: Id<'Brand'>;
  readonly slug: string;
  readonly name: string;
  readonly logoImageId: string | null;
  readonly logoAlt: string | null;
}

/**
 * The brand reads of a storefront showcase (showcases phase 1): `cards` the active brands among
 * the ids that have a live product in the Market, in the asked order; `product-brands` the active
 * brand of each live product; `brand-products` the live products of one active brand (like
 * {@link CatalogFacade.brandProductIdsById}); `names` the active brands among the ids, with or
 * without live products (the mega menu settings name the brand pages they hold); `by-slug` the id
 * of the active brand with this page address, with or without live products, or null. Ids that are
 * malformed, unknown, not active or (all but `names`) without live products are absent, never an
 * error.
 */
export type ShowcaseBrandsInput =
  | { readonly kind: 'cards'; readonly brandIds: readonly string[] }
  | { readonly kind: 'names'; readonly brandIds: readonly string[] }
  | { readonly kind: 'product-brands'; readonly productIds: readonly Id<'Product'>[] }
  | { readonly kind: 'brand-products'; readonly brandId: string }
  | { readonly kind: 'by-slug'; readonly slug: string };

export type ShowcaseBrandsAnswer =
  | { readonly kind: 'cards'; readonly brands: readonly ShowcaseBrandCard[] }
  | {
      readonly kind: 'names';
      readonly brands: readonly Pick<ShowcaseBrandCard, 'id' | 'slug' | 'name'>[];
    }
  | { readonly kind: 'product-brands'; readonly brands: ReadonlyMap<Id<'Product'>, Id<'Brand'>> }
  | { readonly kind: 'brand-products'; readonly products: BrandProductIds }
  | { readonly kind: 'by-slug'; readonly brandId: Id<'Brand'> | null };

/** The most ids {@link CatalogFacade.pickedProducts} answers (the cap of a product's list). */
export const MAX_PICKED_PRODUCTS = 12;

/** The most photos a product page shows (the library limit of a product is the same). */
export const MAX_PUBLISHED_IMAGES = 8;

/**
 * One photo of a product's published revision, as a buyer may see it: its id and the pixel size
 * of the largest rendition (every rendition keeps the aspect ratio). Never a URL, a key or an
 * uploader: the storefront builds the URL by code from the ids.
 */
export interface PublishedImageRef {
  readonly imageId: Id<'ProductImage'>;
  readonly width: number;
  readonly height: number;
}

/** What `productsForLinking` says about one product (blog package 1). */
export interface ProductLinkFacts {
  /** The product is published and at least one Offer of it is listed. */
  readonly onSale: boolean;
  /** A listed Offer of the asked seller is on this product; false when no seller was asked. */
  readonly soldBySeller: boolean;
}

/** The groups one product is in ({@link CatalogFacade.productGroups}). */
export interface ProductGroups {
  /**
   * The categories of its published revision and every category above them on the live tree, with
   * the ones that were merged into any of those.
   */
  readonly categoryIds: readonly Id<'Category'>[];
  /** Its brand first, then the ones merged into it; empty for none. */
  readonly brandIds: readonly Id<'Brand'>[];
}

/** What a link to a product shows ({@link CatalogFacade.publishedProductCards}). */
export interface PublishedProductCard {
  /** The published name in the asked locale, else the Market's default. Seller-entered text. */
  readonly name: string;
  /** Its primary category, else its first one; null when it has none. */
  readonly categoryId: Id<'Category'> | null;
  /** Its first photo while that is clean, else null; the storefront builds the URL by code. */
  readonly imageId: Id<'ProductImage'> | null;
}

/** A request refused before any read: a code and the fields, never their values. */
export interface CatalogValidationFailed {
  readonly code: 'validation.failed';
  readonly fields: readonly { readonly path: string; readonly code: string }[];
}

/** More than {@link MAX_FACADE_BATCH} keys. The call is refused whole, never truncated. */
/**
 * The shipping and safety fields of an Offer's product (core group plan, phase 1), from the
 * product's PUBLISHED revision. A field is null when that revision was frozen before it existed
 * (or, for dangerous goods, when the author left it empty).
 */
export interface OfferShippingSafety {
  readonly storageTemperature: StorageTemperature | null;
  readonly dangerousGoods: DangerousGoodsClass | null;
  /** The shipping weight and packed size of each variant the published revision carries. */
  readonly variants: ReadonlyMap<Id<'Variant'>, VariantShippingSize>;
}

/** What one packed item of a variant weighs and measures; null: not entered. */
export interface VariantShippingSize {
  readonly weightGrams: number | null;
  /** In millimetres; null unless all three sides were entered. */
  readonly sizeMm: {
    readonly length: number;
    readonly width: number;
    readonly height: number;
  } | null;
}

export interface CatalogBatchTooLarge {
  readonly code: 'batch.too-large';
}

/** A read `dietFacts` needs could not be made (the sellers' shop-level list, a fault): fail closed. */
export interface CatalogUnavailable {
  readonly code: 'catalog.unavailable';
}

/**
 * The diet and allergen facts a buyer may see for one Offer (diet and allergen plan section 7,
 * DA2), from its product's PUBLISHED revision. `recorded: false`: the product holds no food facts
 * ("not recorded", never "free from anything"). Restrictive facts always show; the permissive ones
 * (`statementComplete`, `freeFrom`, `diets`) are empty or false until the facts are reviewed or need
 * no review (`reviewed`). Codes are the Market's allergen and diet codes; labels are the caller's.
 */
export type OfferDietFacts =
  | { readonly recorded: false }
  | {
      readonly recorded: true;
      readonly reviewed: boolean;
      readonly contains: readonly string[];
      /** The product's own "may contain" plus the seller's shop level when handled on site. */
      readonly mayContain: readonly string[];
      readonly statementComplete: boolean;
      readonly freeFrom: readonly string[];
      /** Declared and computed (low-sugar, low-salt, low-carb) diet codes. */
      readonly diets: readonly string[];
    };

/** The answer of `dietFacts`: per published Offer of the request; others are absent. */
export type OfferDietFactsMap = ReadonlyMap<Id<'Offer'>, OfferDietFacts>;

/**
 * The public facade of `catalog` (catalog design 9.1). Every method takes the caller's
 * `CallContext` first, unchanged, and is a thin call of one use case, so the gate runs. Other
 * modules inject {@link CATALOG_FACADE}; they never read catalog's tables.
 *
 * Contracts-only: until catalog slice 7 the production binding is the fail-closed placeholder
 * of ADR-0031 decision 6 and answers **absent for every key**.
 */
export interface CatalogFacade {
  /**
   * The sellers, product and sell units of each requested Offer (at most 200 ids). Advisory
   * only: the answer runs in a read-only unit (ADR-0025 d1) and is never permission to buy.
   * Two use cases behind this method: `anonymous` for a request actor, `system` for the system
   * actor. Not exposed over HTTP.
   */
  offerSellUnits(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<
    Result<OfferSellUnitsMap, AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge>
  >;

  /**
   * The published product name of each requested Offer's product, in `locale` (any locale the
   * product has when that one is missing), at most 200 ids. Rule `system`: for the order emails.
   * An absent key has no published name. The name is seller-entered text: escape it.
   */
  offerNames(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
    locale: string,
  ): Promise<
    Result<
      ReadonlyMap<Id<'Offer'>, string>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  >;

  /**
   * The tax category code of the PUBLISHED revision of each requested Offer's product, at most
   * 200 ids. Rule `anonymous` (a category code is public content). An Offer that is unknown, of
   * another Market or whose product has no published revision is absent; a draft category is
   * never returned. Not exposed over HTTP.
   */
  offerTaxCategories(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Offer'>, string>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  >;

  /**
   * The shipping and safety fields (storage temperature, dangerous-goods class, the weight and size
   * of each variant; core group plan,
   * phase 1) of the PUBLISHED revision of each requested Offer's product, at most 200 ids. Rule
   * `anonymous` (public product content). A field is null when the published revision predates it
   * or (dangerous goods) was left empty. An Offer that is unknown, of another Market, deleted or
   * whose product has no published revision is absent; a draft is never read. For shipping's fleet
   * choice. Not exposed over HTTP.
   */
  offerShippingSafety(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Offer'>, OfferShippingSafety>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  >;

  /**
   * The primary platform category of the PUBLISHED revision of each requested Offer's product, at
   * most 200 ids, for reporting's sales by category (dashboards upgrade phase 3). Rule `system`.
   * An Offer that is unknown, of another Market or whose product has no published revision is
   * absent; a deleted Offer still answers (past sales keep their category). Not exposed over HTTP.
   */
  offerPrimaryCategories(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Offer'>, Id<'Category'>>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  >;

  /**
   * The published product name and published Variant label of each requested (Offer, Variant),
   * in `locale` (any locale present when that one is missing), at most 200 keys. Rule
   * `anonymous` (names are public content once published); callers pass their `CallContext`
   * unchanged. Only PUBLISHED content: a draft or pending name or label is never returned. A key
   * whose Offer is unknown, of another Market or without a published name is absent. Not exposed
   * over HTTP.
   */
  sellUnitLabels(
    context: CallContext,
    keys: readonly SellUnitKey[],
    locale: string,
  ): Promise<
    Result<SellUnitLabelsMap, AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge>
  >;

  /**
   * When each requested (Offer, Variant), at most 200 keys, was on sale as far as catalog knows,
   * from `from` on: the Offer listed on its present product, the Variant published and its `selling`
   * switch on. Ascending, apart, the last one open while it still lasts. The fact behind promotions'
   * was-price rule: a price nobody could buy at was nobody's earlier price. Stock is `inventory`'s,
   * and a paused store or closed hours are not counted out here. A key is absent (not known,
   * never "on sale") when it is unknown, of another Market or deleted, when its Variant is not
   * published now or not of the Offer's present product, when its history does not agree with its
   * present state, or when its Offer or its switch changed more than 200 times since `from`. A known
   * key that was not on sale has an empty list. Two use cases behind it, as `offerSellUnits`.
   * In-process only.
   */
  onSaleSpans(
    context: CallContext,
    keys: readonly SellUnitKey[],
    from: Temporal.Instant,
  ): Promise<Result<OnSaleSpansMap, AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge>>;

  /**
   * The published listing of each requested (Offer, Variant), at most 200 keys, refused whole
   * above (catalog design 9.1; Hassan L7). A key whose Offer is unknown, of another Market,
   * deleted or never published, or whose product is not published, is **absent**: nothing
   * unpublished is ever answered. Two use cases behind this method: `anonymous` for a request
   * actor (no tags: `tags` is always empty, see {@link OfferListingTag}) and `system` for the
   * system actor (tags, with the badge of a valid `active` tag). In-process only.
   */
  offerListings(
    context: CallContext,
    keys: readonly SellUnitKey[],
    locale: string,
  ): Promise<
    Result<OfferListingsMap, AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge>
  >;

  /**
   * The certification badges of each requested Offer (at most {@link MAX_BADGE_OFFERS} distinct
   * ids, else `validation.failed`). Rule `anonymous`. Built only from certification's
   * `evaluateClaims` answer asked live in this call, for the Offers that are published and on
   * sale and only for their stored `active` tags (a stored copy can only restrict, ADR-0028 d3).
   * Fail closed: any failure to ask or read answers an empty map, never a badge from stored data.
   * See {@link OfferBadge}. In-process only; not exposed over HTTP.
   */
  offerBadges(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<Result<OfferBadgesMap, AccessDenied | CatalogValidationFailed>>;

  /**
   * The diet and allergen facts of each requested published Offer (at most
   * {@link MAX_FACADE_BATCH} ids, else `batch.too-large`), for search and the assistant. Rule
   * `anonymous` (request actors) or `system` (jobs). Whether the facts need review is worked out at
   * read time; the permissive facts show only when reviewed or not needed (see
   * {@link OfferDietFacts}). Fail closed: if the sellers' shop-level list or any read fails, the
   * whole call is `catalog.unavailable`, never a partial answer or one without the shop level.
   * In-process only; not exposed over HTTP.
   */
  dietFacts(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<
    Result<
      OfferDietFactsMap,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge | CatalogUnavailable
    >
  >;

  /**
   * The published content of one product, for the buyer's product page. Rule `anonymous`: only
   * a product whose status is `published` with a published revision is answered; a draft, pending
   * or unpublished product, an unknown id and an id of another Market are all `null`, byte-identical.
   * Texts are in `locale` with the INTL-13 fallback (the Market's default locale, then the first
   * locale in code order), exactly as `offerListings` picks them; they are seller-entered text:
   * escape it. Variants are the rows of the published revision whose registry variant is
   * `published` (not proposed, not retired). No image, attribute or tag is read: images wait for
   * the media slice, and a tag is never read by an anonymous rule. In-process only.
   * `attributeLocale` (absent: `locale`) is the language of the attribute names and values:
   * specifications, variant types and their options, and the Variant labels built from them. Each
   * falls back to the Market's default on its own; the product's own texts stay in `locale`.
   */
  publishedProduct(
    context: CallContext,
    productId: Id<'Product'>,
    locale: string,
    attributeLocale?: string,
  ): Promise<Result<PublishedProduct | null, AccessDenied | CatalogValidationFailed>>;

  /**
   * The live products of the ACTIVE brand with this slug in the context's Market: published, with
   * an Offer on sale (the rule of the brand page's count). Rule `anonymous`; an unknown, draft or
   * archived slug is an empty answer, byte-identical. Ids only. In-process only; `search` uses it
   * to list a brand's products.
   */
  brandProductIds(
    context: CallContext,
    slug: string,
  ): Promise<Result<BrandProductIds, AccessDenied | CatalogValidationFailed>>;

  /**
   * Like {@link brandProductIds}, for the ACTIVE brand with this id (a showcase names its brand by
   * id). A malformed, unknown, draft or archived id is the same empty answer. Rule `anonymous`.
   */
  brandProductIdsById(
    context: CallContext,
    brandId: string,
  ): Promise<Result<BrandProductIds, AccessDenied | CatalogValidationFailed>>;

  /**
   * The brand reads of a storefront showcase ({@link ShowcaseBrandsInput}). An `anonymous` /
   * `system` pair: a request reaches `catalog.showcase-brands`, the system actor (search's showcase
   * health job) its twin `catalog.showcase-brands-system`; the answer is the same. Ids only and
   * public brand fields. In-process only.
   */
  showcaseBrands(
    context: CallContext,
    input: ShowcaseBrandsInput,
  ): Promise<Result<ShowcaseBrandsAnswer, AccessDenied | CatalogValidationFailed>>;

  /**
   * The related products an admin picked for a product's page (related products phase 5, showcase
   * source `picked`): ids in the admin's order, at most {@link MAX_PICKED_PRODUCTS}; only
   * published, not paused products, and none when the product itself is not. A malformed, unknown
   * or other-Market id is the same empty answer. An `anonymous` / `system` pair like
   * {@link showcaseBrands}: `catalog.picked-products` and `catalog.picked-products-system`. Search
   * still keeps only products with a sellable Offer. In-process only.
   */
  pickedProducts(
    context: CallContext,
    productId: string,
  ): Promise<Result<readonly Id<'Product'>[], AccessDenied | CatalogUnavailable>>;

  /**
   * The photos of each requested product's PUBLISHED revision, in the revision's order, at most
   * {@link MAX_PUBLISHED_IMAGES} per product and 200 products (refused whole above). Rule
   * `anonymous`: only a product whose status is `published` with a published revision is answered,
   * and only photos that are in that revision and not taken down; a draft or pending photo, an
   * unknown product, another Market's product and a product with no photo are absent from the map.
   * Ids and pixel sizes only. In-process only; the bytes are served by the public photo route.
   */
  publishedProductImages(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Product'>, readonly PublishedImageRef[]>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  >;

  /**
   * Which of the requested product revisions, each named with its product, still waits for
   * review (it is its product's pending revision now), at most 200, refused whole above. Rule `system`: for the admins' review
   * notice (in-app notifications package 3). An unknown id, another Market's, a published or a
   * replaced revision is absent. Ids only. In-process only.
   */
  pendingProductRevisions(
    context: CallContext,
    revisions: readonly {
      readonly productId: Id<'Product'>;
      readonly revisionId: Id<'ProductRevision'>;
    }[],
  ): Promise<
    Result<
      ReadonlySet<Id<'ProductRevision'>>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  >;

  /**
   * The owning seller of each requested SELLER product, at most 200, refused whole above. Rule
   * `system`: for the sellers' product notices (in-app notifications package 4). A PLATFORM
   * product, an unknown id and another Market's are absent. Ids only. In-process only.
   */
  sellerProductOwners(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Product'>, Id<'Seller'>>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  >;

  /**
   * Which of the requested sellers have a product of their own or an Offer, a draft included, at
   * most 200, refused whole above. Rule `system`: for the reminder to a newly approved seller
   * (seller sign-up PR 3.4). Ids only. In-process only.
   */
  sellersWithProducts(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<ReadonlySet<Id<'Seller'>>, AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge>
  >;

  /**
   * When each of the requested sellers first had a product on sale, also when it is off sale or
   * deleted now; a seller that never had one is absent. At most 200, refused whole above. Rule
   * `system`: for reporting's seller sign-up funnel (seller sign-up 4.2). In-process only.
   */
  sellersFirstOnSale(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Seller'>, Temporal.Instant>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  >;

  /**
   * For a blog post that links to products: per requested product that is published, whether it is
   * on sale now and whether `sellerId` (when given) sells it, at most 200, refused whole above. Rule
   * `anonymous`; ids and two flags only. An unknown product, another Market's and a product that
   * is not published are absent. In-process only.
   */
  productsForLinking(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
    sellerId: Id<'Seller'> | null,
  ): Promise<
    Result<
      ReadonlyMap<Id<'Product'>, ProductLinkFacts>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  >;

  /**
   * Which categories and which brand each requested product that is published is in, at most 200,
   * refused whole above, for promotions aimed at a category or a brand (marketing plan PR 2.1). A
   * category or brand that was merged away still finds the products of the one that took it. An
   * unknown product, another Market's and one that is not published are absent. An `anonymous` /
   * `system` pair: ids a buyer sees on the product page. In-process only.
   */
  productGroups(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'Product'>, ProductGroups>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge | CatalogUnavailable
    >
  >;

  /**
   * What a menu of the buyer site shows of the products it links to: per requested product a buyer
   * can open now (published, not paused; with or without an Offer on sale) its name, primary
   * category and first photo, at most 200, refused whole above. `locale` falls back to the
   * Market's default. Rule `anonymous`: no price, stock, tag or seller. Any other product is
   * absent. In-process only.
   */
  publishedProductCards(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
    locale?: string,
  ): Promise<
    Result<
      ReadonlyMap<Id<'Product'>, PublishedProductCard>,
      AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge
    >
  >;

  /**
   * Puts an Offer on catalog's post-publication review list because of its first price
   * (risk-based Offer approval slice 6; pricing's R4 check). Rule `system`: pricing's subscriber of
   * its own `pricing.offer-post-review-flagged.v1`, with the delivery's Market. Idempotent on
   * (Market, Offer, reason, `sourceRef`, the pricing record id): a redelivery writes nothing. An
   * unknown or deleted Offer, or a seller that is not the Offer's, answers ok with nothing written.
   * Codes and ids only: never an amount. A refusal is an error the subscriber throws, so the
   * delivery is retried. In-process only.
   */
  referOfferForPostReview(
    context: CallContext,
    referral: OfferPostReviewReferral,
  ): Promise<Result<{ readonly code: string }, { readonly code: string }>>;
}

/** Why pricing refers an Offer for post-publication review (slice 6). */
export type OfferPostReviewReferralReason =
  'price-no-reference' | 'price-reference-unavailable' | 'price-recheck-outside';

/** One referral of {@link CatalogFacade.referOfferForPostReview}: ids and a reason code only. */
export interface OfferPostReviewReferral {
  readonly offerId: Id<'Offer'>;
  readonly sellerId: Id<'Seller'>;
  readonly reason: OfferPostReviewReferralReason;
  /** The pricing record the referral is about (the idempotency key). */
  readonly sourceRef: string;
}

/** Nest token of the {@link CatalogFacade}, provided and exported by `CatalogModule`. */
export const CATALOG_FACADE = Symbol('CATALOG_FACADE');
