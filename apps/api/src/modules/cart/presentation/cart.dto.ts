import { ApiProperty } from '@nestjs/swagger';

// Bodies and answers of the cart routes. Ids, codes and minor-unit strings only.

export class MoneyView {
  @ApiProperty({ description: 'Minor units as a string of digits.', example: '1999' })
  amount!: string;

  @ApiProperty({ description: 'ISO 4217, the Market currency.' })
  currency!: string;
}

export class AddItemRequest {
  @ApiProperty({ format: 'uuid' })
  offerId!: string;

  @ApiProperty({ format: 'uuid' })
  variantId!: string;

  @ApiProperty({
    description: 'A whole number from 1. Limited to the Market maximum or what is left.',
  })
  quantity!: number;
}

export class SetQuantityRequest {
  @ApiProperty({ description: 'The new quantity, a whole number from 1.' })
  quantity!: number;
}

export class LineWrittenView {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  lineId!: string | null;

  @ApiProperty()
  quantity!: number;

  @ApiProperty({ description: 'False when the request changed nothing.' })
  changed!: boolean;

  @ApiProperty({
    enum: ['market-ceiling', 'only-left'],
    nullable: true,
    description: 'Set when the quantity was limited.',
  })
  clamped!: 'market-ceiling' | 'only-left' | null;
}

export class AvailabilityView {
  @ApiProperty({ enum: ['in-stock', 'low', 'out'] })
  status!: 'in-stock' | 'low' | 'out';

  @ApiProperty({ type: Number, nullable: true })
  onlyLeft!: number | null;
}

export class LineDisplayView {
  @ApiProperty({ format: 'uuid' }) productId!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The published product name in the Market's default locale; seller text.",
  })
  productName!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'The published Variant label.' })
  variantLabel!: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'The first clean image of the published revision, served at ' +
      'catalog/public-images/:market/:productId/:imageId/:size.',
  })
  imageId!: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "The product's primary category in the published revision; for the picture only.",
  })
  categoryId!: string | null;
}

export class CartLineView {
  @ApiProperty({ format: 'uuid' }) lineId!: string;
  @ApiProperty({ format: 'uuid' }) offerId!: string;
  @ApiProperty({ format: 'uuid' }) variantId!: string;
  @ApiProperty() quantity!: number;

  @ApiProperty({
    enum: ['buyable', 'unavailable', 'check-unavailable'],
    description: 'check-unavailable: a check failed, so the line is not buyable right now.',
  })
  state!: 'buyable' | 'unavailable' | 'check-unavailable';

  @ApiProperty({
    enum: ['offer-unavailable', 'seller-not-eligible', 'no-valid-price', 'out-of-stock'],
    nullable: true,
  })
  reason!: string | null;

  @ApiProperty({ type: MoneyView, nullable: true })
  unitPrice!: MoneyView | null;

  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description: 'The price when the line was added, when the price has changed since.',
  })
  previousPrice!: MoneyView | null;

  @ApiProperty({ type: AvailabilityView, nullable: true })
  availability!: AvailabilityView | null;

  @ApiProperty({
    type: LineDisplayView,
    nullable: true,
    description: 'Null when catalog has no published listing for the unit (or did not answer).',
  })
  display!: LineDisplayView | null;
}

export class MinimumOrderStateView {
  @ApiProperty({
    enum: ['not-applicable', 'none', 'met', 'below-minimum', 'check-unavailable'],
    description:
      'not-applicable: no buyable line. none: the seller set no minimum. met / below-minimum: ' +
      "the subtotal of the buyable lines against the seller's minimum (shipping not counted; " +
      'below-minimum blocks checkout for this seller only). check-unavailable: the minimum ' +
      'could not be checked, so checkout is blocked for this seller.',
  })
  state!: 'not-applicable' | 'none' | 'met' | 'below-minimum' | 'check-unavailable';

  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description: "The seller's minimum order (public) for met and below-minimum; else null.",
  })
  minimum!: MoneyView | null;
}

export class StoreLogoView {
  @ApiProperty({ description: 'Names the image in `GET sellers/stores/:slug/images/:id/:size`.' })
  id!: string;

  @ApiProperty({ description: 'Pixels of the `large` size.' })
  width!: number;

  @ApiProperty({ description: 'Pixels of the `large` size.' })
  height!: number;
}

export class SellerGroupView {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  sellerId!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The public store name ("Sold by"); null when unknown or not answered.',
  })
  sellerName!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The seller's published store address (/s/<slug>); null when the store page is not published.",
  })
  storeSlug!: string | null;

  @ApiProperty({
    type: StoreLogoView,
    nullable: true,
    description: "The published store's logo; null when it has none or it could not be read.",
  })
  logo!: StoreLogoView | null;

  @ApiProperty({ type: MoneyView, nullable: true })
  subtotal!: MoneyView | null;

  @ApiProperty({ type: MinimumOrderStateView })
  minimumOrder!: MinimumOrderStateView;

  @ApiProperty({ type: [CartLineView] })
  lines!: CartLineView[];
}

export class CartViewBody {
  @ApiProperty({ type: [SellerGroupView] })
  groups!: SellerGroupView[];

  @ApiProperty()
  lineCount!: number;

  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description:
      'For display only: the tax already included in the prices of the buyable lines, before any ' +
      'discount and without delivery. Null when it cannot be worked out for every buyable line ' +
      '(show no figure then) or when there is none. Checkout works out the tax of the order itself.',
  })
  includedTax!: MoneyView | null;

  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description:
      'For display only: what the buyable lines get off without a code and whoever buys (sales ' +
      'and offers of the sellers), so the cart agrees with the sale prices shown on the site. ' +
      "Null when there is none or it cannot be told. A signed-in buyer's own discounts and codes " +
      'are in the order summary; checkout prices the order itself.',
  })
  discount!: MoneyView | null;
}

export class RemovedView {
  @ApiProperty()
  removed!: true;
}

export class MergedView {
  @ApiProperty()
  merged!: boolean;

  @ApiProperty({ type: [Object], description: 'Lines whose quantity was limited.' })
  clamped!: { offerId: string; variantId: string; clamped: 'market-ceiling' | 'only-left' }[];

  @ApiProperty({ type: [Object], description: 'Guest lines left out: the cart is full.' })
  notAdded!: { offerId: string; variantId: string }[];
}

export class SaveForLaterRequest {
  @ApiProperty({ format: 'uuid', description: "A line of the customer's cart." })
  lineId!: string;
}

export class SavedView {
  @ApiProperty({ format: 'uuid' })
  savedId!: string;
}

export class SavedItemBody {
  @ApiProperty({ format: 'uuid' }) savedId!: string;
  @ApiProperty({ format: 'uuid' }) offerId!: string;
  @ApiProperty({ format: 'uuid' }) variantId!: string;
  @ApiProperty({ format: 'date-time' }) savedAt!: string;

  @ApiProperty({ enum: ['buyable', 'unavailable', 'check-unavailable'] })
  state!: 'buyable' | 'unavailable' | 'check-unavailable';

  @ApiProperty({
    enum: ['offer-unavailable', 'seller-not-eligible', 'no-valid-price', 'out-of-stock'],
    nullable: true,
  })
  reason!: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  sellerId!: string | null;

  @ApiProperty({ type: MoneyView, nullable: true })
  unitPrice!: MoneyView | null;

  @ApiProperty({ type: AvailabilityView, nullable: true })
  availability!: AvailabilityView | null;

  @ApiProperty({ type: LineDisplayView, nullable: true })
  display!: LineDisplayView | null;

  @ApiProperty({ type: String, nullable: true, description: 'The public store name.' })
  sellerName!: string | null;
}

export class SavedListView {
  @ApiProperty({ type: [SavedItemBody] })
  items!: SavedItemBody[];
}
