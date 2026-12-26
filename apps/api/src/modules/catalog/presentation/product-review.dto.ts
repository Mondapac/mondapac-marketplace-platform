import {
  DANGEROUS_GOODS_CLASSES,
  NET_QUANTITY_UNITS,
  STORAGE_TEMPERATURES,
} from '@mondapac/shared-kernel';
import { ApiExtraModels, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PRODUCT_CHANGE_REASONS } from '../domain/events';
import { REVIEW_CHECK_CODES } from '../domain/review-check-codes';
import { TopicRefBody } from './topic.dto';

// Bodies and answers of the admin product revision review routes (catalog design 4.2, 8.2, 8.3a).
// Ids and codes only.

export class ProductRevisionApproveRequest {
  @ApiProperty({
    minimum: 1,
    description: 'The product version the reviewer saw (a row of the review queue).',
  })
  version!: number;

  @ApiProperty({
    enum: REVIEW_CHECK_CODES,
    isArray: true,
    description:
      'The named checks the reviewer ticked. Every check the row lists in `requiredChecks` must be here.',
  })
  checksConfirmed!: string[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    minLength: 10,
    maxLength: 500,
    description:
      'Why the reviewer accepts a tax category other than the main category gives. Required when ' +
      '`tax.differs` of the read is true (else 409 review.tax-reason-required); not stored otherwise.',
  })
  taxReason?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      '`tax.categoryDefault` of the read the reason is about, required with `taxReason`. Another value now is 409 conflict.stale.',
  })
  taxDefaultSeen?: string | null;
}

export class ProductRevisionRequestChangesRequest {
  @ApiProperty({
    minimum: 1,
    description: 'The product version the reviewer saw (a row of the review queue).',
  })
  version!: number;

  @ApiProperty({
    enum: PRODUCT_CHANGE_REASONS,
    description: 'Why the seller must change the product.',
  })
  reasonCode!: string;
}

export class ProductRevisionDecided {}

class RevisionTextDto {
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) shortDescription!: string | null;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
}

/** How much product the pack holds (core group phase 2). */
export class NetQuantityDto {
  @ApiProperty({ description: 'Greater than 0, at most 1,000,000, up to three decimal places.' })
  amount!: number;
  @ApiProperty({ enum: NET_QUANTITY_UNITS, description: '`l` is litres; `each` counts items.' })
  unit!: string;
}

class RevisionVariantDto {
  @ApiProperty({ format: 'uuid' }) variantId!: string;
  @ApiProperty() position!: number;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'Option code to value.',
  })
  optionValues!: Record<string, string>;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'Locale to label.',
  })
  labels!: Record<string, string>;
  @ApiProperty({ nullable: true, type: String, description: '14 digits.' }) gtin!: string | null;
  @ApiProperty({ nullable: true, type: Number }) shippingWeightGrams!: number | null;
  @ApiProperty({ nullable: true, type: Number }) shippingLengthMm!: number | null;
  @ApiProperty({ nullable: true, type: Number }) shippingWidthMm!: number | null;
  @ApiProperty({ nullable: true, type: Number }) shippingHeightMm!: number | null;
  @ApiProperty({
    nullable: true,
    type: () => NetQuantityDto,
    description: 'How much product the pack holds (core group phase 2); null when none was given.',
  })
  netQuantity!: NetQuantityDto | null;
  @ApiProperty({ type: [String], description: 'Photo ids; the first is the primary.' })
  imageIds!: string[];
}

export class AdminRevisionContentDto {
  @ApiProperty({ format: 'uuid' }) revisionId!: string;
  @ApiProperty() revisionNo!: number;
  @ApiProperty({ enum: ['submission', 'revert', 'tax-override', 'category-override'] })
  kind!: string;
  @ApiProperty({ enum: ['seller', 'admin'] }) authorKind!: string;
  @ApiProperty({ description: 'ISO instant.' }) submittedAt!: string;
  @ApiProperty({
    type: 'object',
    additionalProperties: { $ref: '#/components/schemas/RevisionTextDto' },
    description: 'Locale to texts.',
  })
  texts!: Record<string, RevisionTextDto>;
  @ApiProperty({ type: [String], description: 'Platform category ids, in order.' })
  categoryIds!: string[];
  @ApiProperty({
    type: [String],
    description: 'Topic ids in the order entered (empty when none); named in `topicRefs`.',
  })
  topicIds!: string[];
  @ApiProperty() taxCategoryCode!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: [...STORAGE_TEMPERATURES],
    description: 'Storage temperature; null on a revision frozen before the field.',
  })
  storageTemperature!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: [...DANGEROUS_GOODS_CLASSES],
    description: 'Dangerous-goods class; null when not set.',
  })
  dangerousGoods!: string | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'Attribute code to value, or to a locale map for a localizable attribute.',
  })
  attributeValues!: Record<string, unknown>;
  @ApiProperty({ type: [RevisionVariantDto] }) variants!: RevisionVariantDto[];
  @ApiProperty({
    type: [String],
    description: 'Photo ids in order; the photos come from .../revisions/:r/images.',
  })
  imageIds!: string[];
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string', enum: ['typed', 'ai-unchanged', 'ai-edited'] },
    nullable: true,
    example: { 'description.en': 'ai-edited' },
    description:
      'Where each description came from, built by the server at submit by comparing it with the ' +
      "texts the AI writer issued for the product (never the client's word): `description.<locale>` " +
      'to typed, ai-unchanged or ai-edited. Null when the product had no AI suggestion.',
  })
  fieldProvenance!: Record<string, 'typed' | 'ai-unchanged' | 'ai-edited'> | null;
}

class RevisionDecisionDto {
  @ApiProperty({ enum: ['published', 'changes-requested', 'superseded'] }) outcome!: string;
  @ApiProperty({ nullable: true, type: String, description: 'reviewed | auto | admin-authored.' })
  publishKind!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'resubmitted | withdrawn | promoted | matched.',
  })
  supersededCause!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'The reason code of a send-back.' })
  reasonCode!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "Why the reviewer accepted a tax category other than the category's.",
  })
  taxReason!: string | null;
  @ApiProperty({ enum: ['admin', 'seller', 'system'] }) decidedByKind!: string;
  @ApiProperty({ description: 'ISO instant.' }) decidedAt!: string;
}

class TaxDefaultSeenDto {
  @ApiProperty({ nullable: true, type: String, description: 'null: the seller had to choose.' })
  taxCategoryCode!: string | null;
}

class RevisionTaxDto {
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The tax category the main category gives now; null: the seller must choose.',
  })
  categoryDefault!: string | null;
  @ApiProperty({
    nullable: true,
    type: TaxDefaultSeenDto,
    description: 'What it gave when the seller submitted; null: not recorded.',
  })
  atSubmit!: TaxDefaultSeenDto | null;
  @ApiProperty({ nullable: true, type: String, description: "The seller's reason, or null." })
  sellerReason!: string | null;
  @ApiProperty({
    description:
      'The revision differs from what the category gives now: approving needs a reason, unless ' +
      'accepted.',
  })
  differs!: boolean;
  @ApiProperty({
    description:
      'An admin accepted this difference before and the revision keeps the published tax category ' +
      'and main category: approving needs no reason.',
  })
  accepted!: boolean;
}

class RevisionHistoryDto {
  @ApiProperty({ format: 'uuid' }) revisionId!: string;
  @ApiProperty() revisionNo!: number;
  @ApiProperty({ enum: ['submission', 'revert', 'tax-override', 'category-override'] })
  kind!: string;
  @ApiProperty({ enum: ['seller', 'admin'] }) authorKind!: string;
  @ApiProperty({ description: 'ISO instant.' }) submittedAt!: string;
  @ApiProperty({ type: RevisionDecisionDto, nullable: true })
  decision!: RevisionDecisionDto | null;
}

@ApiExtraModels(RevisionTextDto)
export class ProductRevisionAdminReadDto {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty() productCode!: string;
  @ApiProperty() typeCode!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ description: 'The product version a decision must name.' }) version!: number;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ nullable: true, type: String }) storeName!: string | null;
  @ApiProperty({
    enum: ['pending', 'published', 'closed'],
    description: 'pending waits for a decision; published is live; closed was decided or replaced.',
  })
  state!: string;
  @ApiProperty() firstPublication!: boolean;
  @ApiProperty({ type: [String], description: 'Classification codes (what changed).' })
  reasons!: string[];
  @ApiProperty({
    enum: REVIEW_CHECK_CODES,
    isArray: true,
    description: 'The checks an approval must confirm; empty unless pending.',
  })
  requiredChecks!: string[];
  @ApiProperty({
    type: [String],
    description: 'gtin.duplicate-platform or gtin.duplicate (advice only); empty unless pending.',
  })
  warnings!: string[];
  @ApiProperty({ type: AdminRevisionContentDto }) revision!: AdminRevisionContentDto;
  @ApiProperty({ type: RevisionTaxDto }) tax!: RevisionTaxDto;
  @ApiProperty({
    type: [TopicRefBody],
    description: 'The topics of the revision and of the published one, each once.',
  })
  topicRefs!: TopicRefBody[];
  @ApiProperty({
    type: 'object',
    properties: {
      added: { type: 'array', items: { type: 'string', format: 'uuid' } },
      removed: { type: 'array', items: { type: 'string', format: 'uuid' } },
    },
    description:
      'Topic ids the revision adds to and removes from the published set (all added before the ' +
      'first publication). A reorder is neither.',
  })
  topicDiff!: { added: string[]; removed: string[] };
  @ApiProperty({
    type: AdminRevisionContentDto,
    nullable: true,
    description: 'The published revision; null before the first publication.',
  })
  published!: AdminRevisionContentDto | null;
  @ApiProperty({ type: [RevisionHistoryDto], description: 'Newest first, at most 50.' })
  history!: RevisionHistoryDto[];
}

// ---- the revision history of a product (revision history phase 4) --------------------------

export class ProductRevisionActorBody {
  @ApiProperty({
    enum: ['member', 'platform', 'seller', 'system', 'team'],
    description:
      "member: a person of the asker's own side (displayName null: a former member); platform: " +
      'Mondapac staff seen by a seller, never named; seller: the shop, seen by an admin; system: an ' +
      "automatic step; team: a member of the asking seller's team whose name could not be read.",
  })
  kind!: string;
  @ApiProperty({ nullable: true, type: String, description: 'The display name, never an address.' })
  displayName!: string | null;
}

export class ProductRevisionHistoryDecisionBody {
  @ApiProperty({ enum: ['published', 'changes-requested', 'superseded'] }) outcome!: string;
  @ApiProperty({ nullable: true, type: String, description: 'reviewed | auto | admin-authored' })
  publishKind!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'resubmitted | withdrawn | promoted | matched',
  })
  supersededCause!: string | null;
  @ApiProperty({ nullable: true, type: String }) reasonCode!: string | null;
  @ApiProperty({ description: 'ISO instant.' }) at!: string;
  @ApiProperty({ type: ProductRevisionActorBody }) by!: ProductRevisionActorBody;
}

export class ProductTaxCorrectionBody {
  @ApiProperty({ nullable: true, type: String }) fromTaxCode!: string | null;
  @ApiProperty() toTaxCode!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Written for the seller to read.' })
  reason!: string | null;
}

export class ProductRevisionHistoryItemBody {
  @ApiProperty({ format: 'uuid' }) revisionId!: string;
  @ApiProperty() no!: number;
  @ApiProperty({ enum: ['submission', 'revert', 'tax-override', 'category-override'] })
  kind!: string;
  @ApiProperty({ description: 'ISO instant: when it was sent.' }) at!: string;
  @ApiProperty({ type: ProductRevisionActorBody }) by!: ProductRevisionActorBody;
  @ApiProperty({ description: 'An admin sent it while acting as the seller (admin route only).' })
  actingAs!: boolean;
  @ApiProperty({ type: [String], description: 'Sensitive-change codes (what changed).' })
  reasons!: string[];
  @ApiProperty({
    type: ProductTaxCorrectionBody,
    nullable: true,
    description: 'What an admin’s tax correction did and why; null for any other kind.',
  })
  taxCorrection!: ProductTaxCorrectionBody | null;
  @ApiProperty({ enum: ['published', 'pending'], nullable: true, type: String })
  current!: string | null;
  @ApiProperty({ type: ProductRevisionHistoryDecisionBody, nullable: true })
  decision!: ProductRevisionHistoryDecisionBody | null;
}

export class ProductRevisionHistoryBody {
  @ApiProperty({ type: [ProductRevisionHistoryItemBody], description: 'Newest first.' })
  items!: ProductRevisionHistoryItemBody[];
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'The `before` of the next (older) page, or null on the last page.',
  })
  next!: number | null;
  @ApiProperty({ description: 'How many revisions the product has in all.' }) total!: number;
}
