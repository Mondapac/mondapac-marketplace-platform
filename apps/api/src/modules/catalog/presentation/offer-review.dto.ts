import { ApiExtraModels, ApiProperty, getSchemaPath } from '@nestjs/swagger';
import { OFFER_CHANGE_REASONS } from '../domain/events';
import { OFFER_REVIEW_REASONS } from '../domain/offer-review-policy';

// Bodies and answers of the admin Offer review routes (catalog design 4.4, 8.2, 9.2). Ids, codes
// and the seller's own Offer content only.

export class OfferApproveRequest {
  @ApiProperty({
    minimum: 1,
    description: 'The Offer version the reviewer saw (a row of the queue).',
  })
  version!: number;

  @ApiProperty({
    required: false,
    type: [String],
    format: 'uuid',
    maxItems: 200,
    description:
      "Business activities v2, phase 5: the review checklist items ticked. Needed on the seller's " +
      'first Offer only: every item of GET offers/:offerId/review-checklist.',
  })
  checklistItemIds?: string[];
}

class OfferChecklistActivityName {
  @ApiProperty() locale!: string;
  @ApiProperty() name!: string;
}

class OfferChecklistItemDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ maxLength: 120 }) text!: string;
}

class OfferChecklistActivityDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() code!: string;
  @ApiProperty({ description: 'False for an inactive activity the seller still carries.' })
  active!: boolean;
  @ApiProperty({ type: [OfferChecklistActivityName] }) names!: OfferChecklistActivityName[];
  @ApiProperty({ type: [OfferChecklistItemDto] }) items!: OfferChecklistItemDto[];
}

class OfferChecklistTickDto {
  @ApiProperty({ format: 'uuid' }) itemId!: string;
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiProperty({ format: 'uuid' }) tickedBy!: string;
  @ApiProperty({ format: 'date-time' }) tickedAt!: string;
}

export class OfferReviewChecklistDto {
  @ApiProperty({ description: 'False when the seller already has a published Offer: no tick.' })
  required!: boolean;
  @ApiProperty({ type: [OfferChecklistActivityDto], description: 'Main activity first.' })
  activities!: OfferChecklistActivityDto[];
  @ApiProperty({ type: [OfferChecklistTickDto], description: 'Stored at the approval.' })
  ticks!: OfferChecklistTickDto[];
}

export class OfferRequestChangesRequest {
  @ApiProperty({
    minimum: 1,
    description: 'The Offer version the reviewer saw (a row of the queue).',
  })
  version!: number;

  @ApiProperty({ enum: OFFER_CHANGE_REASONS, description: 'Why the seller must change the Offer.' })
  reasonCode!: string;
}

class ReviewQueueProduct {
  @ApiProperty({ nullable: true, type: String })
  productCode!: string | null;

  @ApiProperty({ nullable: true, type: String })
  typeCode!: string | null;

  @ApiProperty({ nullable: true, type: String, description: 'Published name, default locale.' })
  name!: string | null;
}

export class ReviewQueueRowDto {
  @ApiProperty({ enum: ['offer-first-publication'] })
  kind!: 'offer-first-publication';

  @ApiProperty({ format: 'uuid' })
  offerId!: string;

  @ApiProperty({ description: 'The version a decision must name.' })
  version!: number;

  @ApiProperty({ format: 'uuid' })
  sellerId!: string;

  @ApiProperty({ nullable: true, type: String, description: 'Public store name, if known.' })
  storeName!: string | null;

  @ApiProperty({ format: 'uuid' })
  productId!: string;

  @ApiProperty({ type: ReviewQueueProduct })
  product!: ReviewQueueProduct;

  @ApiProperty()
  sellerSku!: string;

  @ApiProperty()
  conditionCode!: string;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  description!: Record<string, string>;

  @ApiProperty({ nullable: true, type: String })
  handling!: string | null;

  @ApiProperty({
    enum: OFFER_REVIEW_REASONS,
    isArray: true,
    description:
      "The review reasons of the Offer's latest first-publication decision (reason chips); empty " +
      'when none is stored.',
  })
  reasons!: string[];

  @ApiProperty({
    type: [String],
    description: "The certification type codes of the Offer's open tags, sorted.",
  })
  tagTypes!: string[];

  @ApiProperty({ nullable: true, type: String, description: 'ISO instant; oldest first.' })
  submittedAt!: string | null;

  @ApiProperty({
    type: [String],
    description: 'The row actions the caller may run: `approve`, `request-changes`.',
  })
  actions!: string[];
}

export class ProductRevisionRowDto {
  @ApiProperty({ enum: ['product-revision'] })
  kind!: 'product-revision';

  @ApiProperty({ format: 'uuid' })
  productId!: string;

  @ApiProperty({ format: 'uuid', description: 'The pending revision a decision must name.' })
  revisionId!: string;

  @ApiProperty()
  revisionNo!: number;

  @ApiProperty({ description: 'The product version a decision must name.' })
  version!: number;

  @ApiProperty({ format: 'uuid' })
  sellerId!: string;

  @ApiProperty({ nullable: true, type: String, description: 'Public store name, if known.' })
  storeName!: string | null;

  @ApiProperty({ type: ReviewQueueProduct })
  product!: ReviewQueueProduct;

  @ApiProperty({ description: 'True while the product has never been published.' })
  firstPublication!: boolean;

  @ApiProperty({ type: [String], description: 'What changed, as classification codes.' })
  reasons!: string[];

  @ApiProperty({
    type: [String],
    description: 'The named checks an approval must confirm in `checksConfirmed`.',
  })
  requiredChecks!: string[];

  @ApiProperty()
  hasImages!: boolean;

  @ApiProperty({
    type: [String],
    description:
      'Advice for the reviewer, never a block: `gtin.duplicate-platform` when a GTIN of the ' +
      'revision is carried by a published PLATFORM product, `gtin.duplicate` when it is carried ' +
      'by any other product.',
  })
  warnings!: string[];

  @ApiProperty({ description: 'ISO instant; oldest first.' })
  submittedAt!: string;

  @ApiProperty({
    type: [String],
    description: 'The row actions the caller may run: `approve`, `request-changes`.',
  })
  actions!: string[];
}

/**
 * The whole queue per kind, whatever the filters (also `sellerId`): the counts of the queue's tabs.
 * The number of rows a filtered list holds is `total`.
 */
/** One store of a review list's seller filter options. */
export class QueueSellerDto {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The public store name; null when sellers cannot say.',
  })
  storeName!: string | null;
}

export class ReviewQueueTotals {
  @ApiProperty({ name: 'product-revision', description: 'Pending product revisions.' })
  'product-revision'!: number;

  @ApiProperty({
    name: 'offer-first-publication',
    description: 'Offers waiting for their first publication.',
  })
  'offer-first-publication'!: number;
}

@ApiExtraModels(ReviewQueueRowDto, ProductRevisionRowDto)
export class ReviewQueueList {
  @ApiProperty({
    type: 'array',
    items: {
      oneOf: [
        { $ref: getSchemaPath(ReviewQueueRowDto) },
        { $ref: getSchemaPath(ProductRevisionRowDto) },
      ],
    },
  })
  items!: (ReviewQueueRowDto | ProductRevisionRowDto)[];

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Opaque cursor; send as `afterId` for the next page.',
  })
  nextAfterId!: string | null;

  @ApiProperty({ description: '1-based page number (1 on a cursor read).' }) page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;

  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'The rows the filters keep, whatever the page; with no filter, every Offer and pending ' +
      'product revision in the queue. Null in `prev-next` mode.',
  })
  total!: number | null;

  @ApiProperty({
    type: () => ReviewQueueTotals,
    description:
      'Every row of each kind in the queue, ignoring every filter: use it for the tab badges and ' +
      '`total` for the count of a filtered list.',
  })
  totals!: ReviewQueueTotals;

  @ApiProperty({
    description:
      'True when the store-name part of `q` matched more stores than can be searched (200): the ' +
      'rows of the stores left out are missing from `items` and `total`; narrow the search. ' +
      'False with no `q`.',
  })
  searchCapped!: boolean;

  @ApiProperty({
    type: [QueueSellerDto],
    description:
      'The stores with a row of the kinds `kind` keeps, whatever the other filters (the seller ' +
      'filter options): named stores by name, then unnamed ones by id; at most 100.',
  })
  sellers!: QueueSellerDto[];

  @ApiProperty({ description: 'More stores have rows than `sellers` holds (100).' })
  sellersCapped!: boolean;
}

export class OfferDecided {}
