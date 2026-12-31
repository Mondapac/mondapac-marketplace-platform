import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

// Bodies of the storefront search route. A certification seal is never indexed text: a card's
// `badges` are catalog's live `offerBadges` (built from `evaluateClaims`), asked per request.

export class ProductImageRefBody {
  @ApiProperty({
    format: 'uuid',
    description:
      'The photo id. The storefront builds the URL by code: ' +
      '`GET /catalog/public-images/{market}/{productId}/{imageId}/{thumb|medium|large}`.',
  })
  imageId!: string;
  @ApiProperty({ description: 'Pixel width of the largest rendition (the ratio holds for all).' })
  width!: number;
  @ApiProperty({ description: 'Pixel height of the largest rendition.' }) height!: number;
  @ApiProperty({ description: 'Text for `alt`: the product name in the Market default locale.' })
  alt!: string;
}

export class SearchMoneyBody {
  @ApiProperty({ description: 'Whole minor units, as decimal text (e.g. "1299").' })
  amount!: string;
  @ApiProperty({ description: 'ISO 4217 code.' }) currency!: string;
}

export class SearchItemPriceBody {
  @ApiProperty({ type: SearchMoneyBody, description: 'The lowest buyer price.' })
  from!: SearchMoneyBody;
  @ApiProperty({ description: 'True when the matching variants differ in price: show "From".' })
  varies!: boolean;
}

export const SALE_DESCRIPTION =
  'Set while a sale of the seller makes this the cheapest price now (decided by promotions for ' +
  'this request): show it instead of the price. Null without one, and when it cannot be told.';

export class SalePackDateBody {
  @ApiProperty({ enum: ['USE_BY', 'BEST_BEFORE'] }) kind!: string;
  @ApiProperty({ format: 'date', description: 'The day on the pack, `YYYY-MM-DD`.' }) date!: string;
}

export class CardSaleBody {
  @ApiProperty({ type: SearchMoneyBody, description: 'What the unit costs now.' })
  from!: SearchMoneyBody;
  @ApiProperty({ description: 'True when the units differ in what they cost now: show "From".' })
  varies!: boolean;
  @ApiProperty({
    type: SearchMoneyBody,
    nullable: true,
    description:
      "The earlier price to show struck through; null unless the Market's was-price rule allows it.",
  })
  was!: SearchMoneyBody | null;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description: 'When the sale ends (UTC); null when it has no end.',
  })
  endsAt!: string | null;
  @ApiProperty({
    type: SalePackDateBody,
    nullable: true,
    description:
      'The date on the pack of the units at this price (a near-expiry sale): show it with the ' +
      'price. Null for ordinary stock.',
  })
  packDate!: SalePackDateBody | null;
}

export class SearchExactMatchBody {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ format: 'uuid' }) variantId!: string;
}

export class ProductSearchItemBody {
  @ApiProperty({ format: 'uuid' }) offerId!: string;
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ description: 'The published name in the Market default locale.' })
  name!: string;
  @ApiProperty({ nullable: true, type: String }) shortText!: string | null;
  @ApiProperty({ type: [String], description: 'Platform category ids of the product.' })
  categoryIds!: string[];
  @ApiProperty({
    type: ProductImageRefBody,
    nullable: true,
    description:
      'The first public photo of the product (published revision, not taken down), or null.',
  })
  primaryImage!: ProductImageRefBody | null;
}

export class CardBadgeBody {
  @ApiProperty({ description: 'The certification type code, as configured (never a fixed list).' })
  typeCode!: string;
  @ApiProperty({ description: 'The type name in the Market default locale: the seal label.' })
  typeName!: string;
  @ApiProperty({
    description:
      "The seal artwork key the type's registry entry names (`text`: show the name as a plain " +
      'badge). Display only.',
  })
  artworkKey!: string;
}

/** The facts a product card shows beyond text and price (seller, seals, low stock). */
export class CardItemBody extends ProductSearchItemBody {
  @ApiProperty({
    nullable: true,
    type: String,
    description: "The seller's public store name; null when it cannot be read.",
  })
  sellerName!: string | null;
  @ApiProperty({
    type: [CardBadgeBody],
    description:
      'The certification seals of the Offer, decided live by certification for this request ' +
      "(certificates only: a seller's own declaration is not a seal); at most 2, one per type. " +
      'Empty when there is none or they cannot be had. Never an id, number, document or link.',
  })
  badges!: CardBadgeBody[];
  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'Units left of the unit the card carts, only when its stock is low ("Only N left"); null ' +
      'otherwise. Never an exact count outside the low band.',
  })
  onlyLeft!: number | null;
}

export class SearchResultItemBody extends CardItemBody {
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description:
      'The variant to open (`/p/{productId}?v={variantId}`): the first matching in-stock variant ' +
      'by the owner order when a variant filter, `price` or an exact GTIN chose it; else null.',
  })
  variantId!: string | null;
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description:
      'The unit the card add button puts in the cart: the only matching in-stock priced variant; ' +
      'null when several match (the buyer picks on the product page) or none is sellable.',
  })
  cartVariantId!: string | null;
  @ApiProperty({
    type: SearchItemPriceBody,
    nullable: true,
    description:
      'The lowest buyer price of the matching in-stock variants (all in-stock variants when ' +
      'nothing narrowed to a variant); null when none is in stock and priced.',
  })
  price!: SearchItemPriceBody | null;
  @ApiProperty({ type: CardSaleBody, nullable: true, description: SALE_DESCRIPTION })
  sale!: CardSaleBody | null;
  @ApiProperty({
    type: [ProductImageRefBody],
    description:
      'All public photos of the product in the published revision order (the first is `primaryImage`); at most 8, empty for none.',
  })
  images!: ProductImageRefBody[];
}

export class SearchFilterOptionBody {
  @ApiProperty({ description: 'The option code: use it in `filter`, never the label.' })
  code!: string;
  @ApiProperty({ description: 'The label in the Market default locale (English fallback).' })
  label!: string;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Products this option would show; null when the scope was too large to count.',
  })
  count!: number | null;
  @ApiProperty({ description: 'Whether the request already picked it.' }) selected!: boolean;
}

export class SearchFilterBoundsBody {
  @ApiProperty({ description: 'Decimal text.' }) min!: string;
  @ApiProperty({ description: 'Decimal text.' }) max!: string;
}

export class SearchFilterPickedBody {
  @ApiProperty({ nullable: true, type: String }) min!: string | null;
  @ApiProperty({ nullable: true, type: String }) max!: string | null;
}

export class SearchFilterBody {
  @ApiProperty({ description: 'The attribute code, the `filter` or `range` name.' }) code!: string;
  @ApiProperty({
    description:
      'The attribute name in the Market default locale. The food filters `food-diet` and ' +
      '`food-free-from` carry an English name and the computed diets (low-sugar, low-salt, ' +
      'low-carb) their code as option label: a client names them by code.',
  })
  name!: string;
  @ApiProperty({
    enum: ['choice', 'range', 'toggle'],
    description:
      '`choice` (several values may be picked), `range` (a number between two bounds) or ' +
      '`toggle` (only yes: option code `true`). Show more after 8 options; zero-count values ' +
      'are not listed unless picked.',
  })
  kind!: 'choice' | 'range' | 'toggle';
  @ApiProperty({ type: [SearchFilterOptionBody] }) options!: SearchFilterOptionBody[];
  @ApiProperty({ type: SearchFilterBoundsBody, nullable: true, description: 'Range only.' })
  bounds!: SearchFilterBoundsBody | null;
  @ApiProperty({ type: SearchFilterPickedBody, nullable: true, description: 'Range only.' })
  picked!: SearchFilterPickedBody | null;
}

export class SearchCategoryCountBody {
  @ApiProperty({ description: 'A platform category right below the asked one.' })
  categoryId!: string;
  @ApiProperty({ description: 'Its public name.' }) name!: string;
  @ApiProperty({ description: 'Products of the scope in it or under it.' }) count!: number;
}

export class SearchCountsBody {
  @ApiProperty({ description: 'Products (one per product, never Offers) in the scope.' })
  total!: number;
  @ApiProperty({
    description: 'True when the scope was too large to count: `total` is then a lower bound.',
  })
  totalIsCapped!: boolean;
  @ApiProperty({
    type: [SearchCategoryCountBody],
    description:
      'The "In categories" lines: the categories right below the asked one (the top level when ' +
      'none), most products first, at most 12.',
  })
  categories!: SearchCategoryCountBody[];
  @ApiProperty({ description: 'Stores that have a product in the scope.' }) storeCount!: number;
}

export class ProductSearchPageBody {
  @ApiProperty({ type: [SearchResultItemBody], description: 'In rank order for a text query.' })
  items!: SearchResultItemBody[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({
    description:
      'True when the result after this page is visible; hidden matches never change it, so it ' +
      'can be false while a later page still has items. A page can hold fewer than pageSize ' +
      'items when some hits are no longer sellable.',
  })
  hasMore!: boolean;
  @ApiProperty({
    type: [SearchFilterBody],
    description:
      'The listing filters with counts (a category list: the admin-chosen filters; a text search: ' +
      'Brand and Country of origin). Empty for a store or brand list.',
  })
  filters!: SearchFilterBody[];
  @ApiProperty({
    description:
      'True when a filter narrowed the list. A filtered page is `noindex` with the canonical ' +
      'link to the unfiltered category.',
  })
  filtered!: boolean;
  @ApiProperty({ description: 'False when the scope was too large to count (counts are null).' })
  countsComplete!: boolean;
  @ApiProperty({
    type: SearchCountsBody,
    nullable: true,
    description:
      'The size of the query scope (text and category, before attribute filters and price), from ' +
      'the index without the query-time visibility check, so it can briefly include an Offer that ' +
      'just became unsellable. Null for a store or brand list, an exact GTIN hit, and when the ' +
      'category tree cannot be read.',
  })
  counts!: SearchCountsBody | null;
  @ApiProperty({
    type: SearchExactMatchBody,
    nullable: true,
    description:
      '`q` was exactly the GTIN of a published variant of a listed Offer, in stock or not (the ' +
      'product page shows its stock): go straight to that product page with `?v={variantId}`. ' +
      'Null otherwise, and on any page after the first.',
  })
  exactMatch!: SearchExactMatchBody | null;
}

export class SearchQueryParams {
  @ApiPropertyOptional({
    minLength: 2,
    maxLength: 100,
    description:
      'Words to search for (web-search syntax: quotes, OR, -). Omit to browse a category.',
  })
  q?: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'A platform category id.' })
  category?: string;
  @ApiPropertyOptional({
    minLength: 3,
    maxLength: 50,
    description:
      "A store address (slug): lists that store's Offers by name. Not with `q`; may combine with " +
      '`category`. An unknown, retired or not-selling store answers an empty page.',
  })
  store?: string;
  @ApiPropertyOptional({
    maxLength: 80,
    description:
      "A brand address (slug): lists that brand's Offers by name. Not with `q` or `store`; may " +
      'combine with `category`. An unknown, draft or archived brand answers an empty page.',
  })
  brand?: string;
  @ApiPropertyOptional({
    type: [String],
    description:
      'Attribute filters, `<attribute>:<code>[,<code>...]`; see the route. The food filters ' +
      '`food-diet` and `food-free-from` work only while the buyer site shows food data; asked ' +
      'otherwise, the request is refused (503), never widened. Any other food code ' +
      '(`food-contains`, `food-may-contain`, `food-statement` or a raw Food facts attribute) ' +
      'is refused (400, `filter` `unsupported`).',
  })
  filter?: string[];
  @ApiPropertyOptional({
    type: [String],
    description: 'Number ranges, `<attribute>:<min>..<max>`; see the route.',
  })
  range?: string[];
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 1 }) page?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 48, default: 24 }) pageSize?: number;
}

// Bodies of the two shelf routes (storefront reads package).

export class ShelfPageBody {
  @ApiProperty({
    type: [ProductSearchItemBody],
    description: 'In shelf order. Fewer than `limit` items when not enough are sellable.',
  })
  items!: ProductSearchItemBody[];
}

export class BestsellerItemBody extends CardItemBody {
  @ApiProperty({
    type: () => MoneyBody,
    nullable: true,
    description:
      'The lowest buyer price of the in-stock priced variants (tax included); null when none is.',
  })
  price!: MoneyBody | null;
  @ApiProperty({ description: 'True when the variants differ in price: show "From".' })
  priceFrom!: boolean;
  @ApiProperty({ type: CardSaleBody, nullable: true, description: SALE_DESCRIPTION })
  sale!: CardSaleBody | null;
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description: 'The unit the card add button carts: the only in-stock priced variant; else null.',
  })
  cartVariantId!: string | null;
}

export class BestsellersPageBody {
  @ApiProperty({ type: [BestsellerItemBody], description: 'In shelf order.' })
  items!: BestsellerItemBody[];
}

export class MoneyBody {
  @ApiProperty({ description: 'Minor units, as a decimal string.', example: '1299' })
  amount!: string;
  @ApiProperty({ description: 'ISO 4217 code.' }) currency!: string;
}

export class SpecialItemBody extends CardItemBody {
  @ApiProperty({ format: 'uuid', description: 'The Variant the special is on.' })
  variantId!: string;
  @ApiProperty({ type: MoneyBody, description: 'The price a buyer pays now (the special).' })
  price!: MoneyBody;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description:
      'The regular price, to show struck through ("was"). Null unless it is above the special ' +
      "and the Market's was-price rule allows it (the unit sold at that price on enough days of " +
      "the Market's window); a rule that cannot be checked is null too.",
  })
  regularPrice!: MoneyBody | null;
  @ApiProperty({ type: CardSaleBody, nullable: true, description: SALE_DESCRIPTION })
  sale!: CardSaleBody | null;
  @ApiProperty({ description: 'Whether both prices include tax.' }) taxInclusive!: boolean;
  @ApiProperty({ format: 'date-time', description: 'When the special ends (UTC).' })
  specialEndsAt!: string;
}

export class SpecialsPageBody {
  @ApiProperty({ type: [SpecialItemBody], description: 'Newest special first.' })
  items!: SpecialItemBody[];
  @ApiProperty({
    required: false,
    description: 'Only when `page` was asked: whether more specials follow this page.',
  })
  hasMore?: boolean;
}

// Bodies of the Offers page route (marketing plan PR 2.6).

export class OfferItemBody extends CardItemBody {
  @ApiProperty({
    format: 'uuid',
    description: 'The Variant the offer is on: the cheapest one that costs less now.',
  })
  variantId!: string;
  @ApiProperty({ type: MoneyBody, description: 'Its price: the special when it is on special.' })
  price!: MoneyBody;
  @ApiProperty({ description: 'Whether its prices include tax.' }) taxInclusive!: boolean;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description:
      'The price to show struck through beside `price`. Null when the product is only on sale, and ' +
      "unless the Market's was-price rule allows it.",
  })
  regularPrice!: MoneyBody | null;
  @ApiProperty({ type: CardSaleBody, nullable: true, description: SALE_DESCRIPTION })
  sale!: CardSaleBody | null;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description: 'When the special ends (UTC); null when the product is only on sale.',
  })
  specialEndsAt!: string | null;
}

export class OfferCategoryBody {
  @ApiProperty({ format: 'uuid', description: 'A top category.' }) id!: string;
  @ApiProperty() count!: number;
}

export class OfferAreaBody {
  @ApiProperty() code!: string;
  @ApiProperty({ nullable: true, type: String }) name!: string | null;
  @ApiProperty() count!: number;
}

export class OfferFacetsBody {
  @ApiProperty({ type: [OfferCategoryBody], description: 'Most products first.' })
  categories!: OfferCategoryBody[];
  @ApiProperty({
    type: [OfferAreaBody],
    description: "The areas of the products' stores, most products first.",
  })
  areas!: OfferAreaBody[];
}

export class OfferRewardBody {
  @ApiProperty({ enum: ['percent', 'fixed'] }) kind!: 'percent' | 'fixed';
  @ApiProperty({ nullable: true, type: Number, description: 'Basis points, for `percent`.' })
  bps!: number | null;
  @ApiProperty({ nullable: true, type: MoneyBody, description: 'For `fixed`.' })
  amount!: MoneyBody | null;
}

export class OfferLineProductBody {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: Number, description: 'How many a `bundle` needs of it.' })
  quantity!: number | null;
}

export class OfferLineBody {
  @ApiProperty({ description: 'The store address (slug).' }) store!: string;
  @ApiProperty() storeName!: string;
  @ApiProperty({
    enum: ['sale', 'cart', 'buy-get', 'multi-buy', 'bundle'],
    description:
      '`sale`: off each product; `cart`: off the goods of the store; `buy-get`: off the cheapest ' +
      '`getQty` after `buyQty`; `multi-buy`: `groupQty` products for the fixed `reward`; `bundle`: ' +
      'off a set of all the products, each in its `quantity`.',
  })
  kind!: string;
  @ApiProperty({ type: OfferRewardBody }) reward!: OfferRewardBody;
  @ApiProperty({ type: MoneyBody, nullable: true, description: 'The most it takes off an order.' })
  cap!: MoneyBody | null;
  @ApiProperty({ type: MoneyBody, nullable: true }) minSpend!: MoneyBody | null;
  @ApiProperty({ nullable: true, type: Number }) buyQty!: number | null;
  @ApiProperty({ nullable: true, type: Number }) getQty!: number | null;
  @ApiProperty({ nullable: true, type: Number }) groupQty!: number | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'The largest share of an item price it takes off (basis points): of a fixed `reward`, and of ' +
      'a buy-get percent above it when the items differ.',
  })
  maxShareBps!: number | null;
  @ApiProperty({ description: 'Whether only a number of units is sold at it.' })
  limitedUnits!: boolean;
  @ApiProperty({ nullable: true, type: Number }) usesPerCustomer!: number | null;
  @ApiProperty({ nullable: true, type: Number }) timesPerOrder!: number | null;
  @ApiProperty({ description: 'Whether it can be used together with other discounts.' })
  combinable!: boolean;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) endsAt!: string | null;
  @ApiProperty({ description: 'How many products it is for; 0: any product of the store.' })
  productCount!: number;
  @ApiProperty({
    type: [OfferLineProductBody],
    description: 'The first of them; all for a `bundle`.',
  })
  products!: OfferLineProductBody[];
}

export class OffersPageBody {
  @ApiProperty({ type: [OfferItemBody] }) items!: OfferItemBody[];
  @ApiProperty({ description: 'Whether more products follow this page.' }) hasMore!: boolean;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Products under the filters; null when there are more than the list looked at.',
  })
  total!: number | null;
  @ApiProperty({ type: OfferFacetsBody }) facets!: OfferFacetsBody;
  @ApiProperty({
    type: [OfferLineBody],
    description:
      "The stores' own offers that are no price of one product, at most 12; on the first page " +
      'only, and none when a category is asked.',
  })
  storeOffers!: OfferLineBody[];
  @ApiProperty({ description: "The Market's time zone (IANA), to write the ends in." })
  timeZone!: string;
}

// Body of the product page route (storefront reads package).

export class ProductDetailSpecialBody {
  @ApiProperty({ format: 'date-time', description: 'When the special ends (UTC).' })
  endsAt!: string;
}

export class ProductDetailStockBody {
  @ApiProperty({
    enum: ['in-stock', 'low', 'out'],
    description: 'The public stock state; the exact count is never shown.',
  })
  status!: string;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'How many are left, set only when the status is `low`.',
  })
  onlyLeft!: number | null;
}

export class ProductDetailAxisBody {
  @ApiProperty({ description: 'The `code` of one of the `variantTypes`.' }) typeCode!: string;
  @ApiProperty({ description: "The `code` of one of that type's options." }) optionCode!: string;
}

export class ProductDetailVariantOptionBody {
  @ApiProperty() code!: string;
  @ApiProperty({ description: 'The option label in the locale of the page texts.' })
  label!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'A colour `#RRGGBB` for the `swatches` style; null when the option has none.',
  })
  swatch!: string | null;
}

export class ProductDetailVariantTypeBody {
  @ApiProperty({ description: 'The attribute code, e.g. size.' }) code!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['buttons', 'swatches', 'dropdown'] })
  displayStyle!: 'buttons' | 'swatches' | 'dropdown';
  @ApiProperty({
    type: [ProductDetailVariantOptionBody],
    description: 'The options a Variant on the page has, already in display order.',
  })
  options!: ProductDetailVariantOptionBody[];
}

export class ProductDetailSaleBody {
  @ApiProperty({ type: MoneyBody, description: 'What one unit costs any buyer now.' })
  price!: MoneyBody;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description: 'When the sale ends (UTC); null when it has no end.',
  })
  endsAt!: string | null;
  @ApiProperty({
    type: SalePackDateBody,
    nullable: true,
    description:
      'The date on the pack of the units at this price (a near-expiry sale): show it with the ' +
      'price. Null for ordinary stock.',
  })
  packDate!: SalePackDateBody | null;
}

export class ProductDetailUnitBody {
  @ApiProperty({ format: 'uuid' }) variantId!: string;
  @ApiProperty({ nullable: true, type: String, description: 'The published Variant label.' })
  label!: string | null;
  @ApiProperty({
    type: [ProductDetailAxisBody],
    description: 'The option this Variant has on each variant type; empty when it has none.',
  })
  axes!: ProductDetailAxisBody[];
  @ApiProperty({ type: MoneyBody, description: 'The price a buyer pays now.' })
  price!: MoneyBody;
  @ApiProperty({ description: 'Whether the price includes tax.' }) taxInclusive!: boolean;
  @ApiProperty({
    type: ProductDetailSpecialBody,
    nullable: true,
    description: 'Set only while the price is a special.',
  })
  special!: ProductDetailSpecialBody | null;
  @ApiProperty({
    type: ProductDetailSaleBody,
    nullable: true,
    description:
      'Set while a sale of the seller lowers this unit (decided by promotions for this request): ' +
      'show it instead of the price. Null without one, and when it cannot be told.',
  })
  sale!: ProductDetailSaleBody | null;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description:
      'The earlier price to show struck through beside the special or the sale; null unless the ' +
      "Market's was-price rule allows it.",
  })
  regularPrice!: MoneyBody | null;
  @ApiProperty({ type: ProductDetailStockBody }) stock!: ProductDetailStockBody;
}

export class ProductDetailSellerLogoBody {
  @ApiProperty({ description: 'Names the image in `GET sellers/stores/:slug/images/:id/:size`.' })
  id!: string;
  @ApiProperty({ description: 'Pixels of the `large` size.' }) width!: number;
  @ApiProperty({ description: 'Pixels of the `large` size.' }) height!: number;
}

export class ProductDetailSellerBody {
  @ApiProperty({ nullable: true, type: String, description: 'The seller public store name.' })
  storeName!: string | null;
  @ApiPropertyOptional({
    type: String,
    description: 'The URL slug of the seller public page (/s/<slug>); absent when it has none.',
  })
  storeSlug?: string;
  @ApiPropertyOptional({
    type: ProductDetailSellerLogoBody,
    description: 'The published store logo; absent when it has none or it could not be read.',
  })
  logo?: ProductDetailSellerLogoBody;
  @ApiPropertyOptional({
    type: MoneyBody,
    nullable: true,
    description: 'The seller minimum order; null for none. Absent when it cannot be told.',
  })
  minimumOrder?: MoneyBody | null;
}

export class ProductDetailBadgeBody {
  @ApiProperty({ description: 'The certification type code, as configured (never a fixed list).' })
  typeCode!: string;
  @ApiProperty({ description: 'The type name in the Market default locale.' })
  typeName!: string;
  @ApiProperty({
    description:
      "The seal artwork key the type's registry entry names (`text`: a plain badge). Display only.",
  })
  artworkKey!: string;
  @ApiProperty({ enum: ['SELLER', 'MANUFACTURER'] }) basis!: 'SELLER' | 'MANUFACTURER';
  @ApiProperty({
    description: "True when this is the seller's own declaration, not a certificate.",
  })
  sellerClaim!: boolean;
  @ApiProperty({ nullable: true, type: String }) issuerName!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'ISO calendar date (YYYY-MM-DD) the certificate is valid until, or null.',
  })
  validUntilLocalDate!: string | null;
  @ApiProperty() verifiedWithIssuer!: boolean;
}

export class ProductDetailOfferBody {
  @ApiProperty({ format: 'uuid' }) offerId!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ type: ProductDetailSellerBody }) seller!: ProductDetailSellerBody;
  @ApiProperty({
    type: [ProductDetailUnitBody],
    description: 'Priced Variants, in position order.',
  })
  units!: ProductDetailUnitBody[];
  @ApiProperty({
    type: [ProductDetailBadgeBody],
    description:
      'Certification badges of this Offer, decided live by certification when the page is ' +
      'requested; empty when there is none or they cannot be had. Never an ID, certificate ' +
      'number, document or link.',
  })
  badges!: ProductDetailBadgeBody[];
}

export class ProductDetailBrandBody {
  @ApiProperty({ description: 'The brand page slug: `/brands/{slug}` on the storefront.' })
  slug!: string;
  @ApiProperty() name!: string;
}

export class ProductDetailSpecificationValueBody {
  @ApiProperty({ enum: ['text', 'list', 'number', 'boolean', 'date', 'measure'] })
  kind!: 'text' | 'list' | 'number' | 'boolean' | 'date' | 'measure';
  @ApiPropertyOptional({ description: 'kind text: the text (a select label is in the locale).' })
  text?: string;
  @ApiPropertyOptional({ type: [String], description: 'kind list: option labels.' })
  items?: string[];
  @ApiPropertyOptional({
    description:
      'kind number: a decimal string; boolean: true or false; date: YYYY-MM-DD; measure: a ' +
      'decimal string in the unit the seller chose (see `unitLabel`).',
  })
  value?: string | boolean;
  @ApiPropertyOptional({
    description: "kind measure: the unit's label in the asked locale, else English (e.g. kg).",
  })
  unitLabel?: string;
}

export class ProductDetailSpecificationBody {
  @ApiProperty() code!: string;
  @ApiProperty({
    description:
      "The attribute name in the asked locale, else the Market's fallback locale (English).",
  })
  name!: string;
  @ApiProperty({ type: ProductDetailSpecificationValueBody })
  value!: ProductDetailSpecificationValueBody;
}

export class ProductDetailSpecificationGroupBody {
  @ApiProperty({ description: 'The family group code, e.g. details.' }) groupCode!: string;
  @ApiProperty({ type: [ProductDetailSpecificationBody] })
  specifications!: ProductDetailSpecificationBody[];
}

export class ProductDetailVariantImagesBody {
  @ApiProperty({ format: 'uuid' }) variantId!: string;
  @ApiProperty({
    type: [String],
    description:
      'The photo ids this Variant shows, main photo first. Each is one of the `images` of the ' +
      'product; build the URL like any photo.',
  })
  imageIds!: string[];
}

export class ProductDetailBody {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ description: 'The published name in the Market default locale.' })
  name!: string;
  @ApiProperty({ nullable: true, type: String }) shortDescription!: string | null;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty({ type: [String], description: 'Platform category ids, in the revision order.' })
  categoryIds!: string[];
  @ApiProperty({
    type: ProductDetailBrandBody,
    nullable: true,
    description: "The product's brand while it is active; null for none.",
  })
  brand!: ProductDetailBrandBody | null;
  @ApiProperty({
    type: [ProductDetailSpecificationGroupBody],
    description:
      'Attribute values the product page lists (not drafts, shown on the product page), grouped by family group in the family order; empty for none.',
  })
  specifications!: ProductDetailSpecificationGroupBody[];
  @ApiProperty({
    type: [ProductImageRefBody],
    description:
      'Public photos in the published revision order (the first is the main one); at most 8.',
  })
  images!: ProductImageRefBody[];
  @ApiProperty({
    type: [ProductDetailVariantImagesBody],
    description:
      'The photos of each Variant that picked some of the product photos; a Variant not listed shows the product photos. Never more than the product photos.',
  })
  variantImages!: ProductDetailVariantImagesBody[];
  @ApiProperty({
    type: [ProductDetailVariantTypeBody],
    description:
      'How the buyer chooses between the Variants on the page: one entry per variant type, in ' +
      'display order. Empty when there is one Variant or the options do not tell the Variants ' +
      'apart: the page then lists the unit labels.',
  })
  variantTypes!: ProductDetailVariantTypeBody[];
  @ApiProperty({
    type: [ProductDetailOfferBody],
    description: 'At least one Offer, lowest unit price first.',
  })
  offers!: ProductDetailOfferBody[];
}

export class StoreSearchItemBody {
  @ApiProperty({ description: 'The store address (`/s/<slug>` on the buyer site).' }) slug!: string;
  @ApiProperty({ description: 'The public store name of the approved revision.' }) name!: string;
  @ApiProperty({
    description:
      'Indexed (sellable) Offers of the store, one per product it sells; from the index, not ' +
      're-checked one by one.',
  })
  productCount!: number;
}

export class StoreSearchPageBody {
  @ApiProperty({ type: [StoreSearchItemBody], description: 'In rank order.' })
  items!: StoreSearchItemBody[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({
    description:
      'True when the next store is visible; hidden matches never change it, so it can be false ' +
      'while a later page still has items.',
  })
  hasMore!: boolean;
}

export class SuggestProductBody {
  @ApiProperty({
    format: 'uuid',
    description: 'The product page id (the same id as `productId` of `GET /search/products`).',
  })
  productId!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ description: 'The public name of the store of the shown Offer.' })
  sellerName!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null when no name can be read.' })
  categoryName!: string | null;
  @ApiProperty({
    type: ProductImageRefBody,
    nullable: true,
    description: 'The first public photo of the product, or null. No price, by rule.',
  })
  image!: ProductImageRefBody | null;
}

export class SuggestStoreBody {
  @ApiProperty({ description: 'The store address (`/s/<slug>` on the buyer site).' })
  storeSlug!: string;
  @ApiProperty({ description: 'The public store name.' }) name!: string;
  @ApiProperty({
    description: 'Indexed (sellable) Offers of the store, one per product it sells.',
  })
  productCount!: number;
}

export class SuggestBody {
  @ApiProperty({ type: [SuggestProductBody], description: 'At most 5, one per product.' })
  products!: SuggestProductBody[];
  @ApiProperty({ type: [SuggestStoreBody], description: 'At most 3.' })
  stores!: SuggestStoreBody[];
  @ApiProperty({
    description:
      'Products in the query scope, as `GET /search/products` counts them (from the index, without ' +
      'the query-time check); 0 for a `q` shorter than 2 characters.',
  })
  total!: number;
  @ApiProperty({ description: 'True when the scope was too large to count: `total` is a floor.' })
  totalIsCapped!: boolean;
}
