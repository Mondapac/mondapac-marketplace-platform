import { ApiProperty } from '@nestjs/swagger';
import { SELLER_REVIEW_REASONS } from '../domain/offer-review-policy';

// Body and answer of the seller Offer routes (catalog design 4.4, 8.2; OFR-02, OFR-03; slice 7a-3).
// Ids and codes only. The one exception is a refused unknown key: it is cut and sanitised, and
// the panel renders it as text only.

export class OwnOfferCreateRequest {
  @ApiProperty({ format: 'uuid', description: 'A published PLATFORM product. A UUID v7.' })
  productId!: string;

  @ApiProperty({
    description: "The seller's own SKU, unique among the seller's open Offers (CAT-10).",
  })
  sellerSku!: string;

  @ApiProperty({ description: "One of the Market's catalog.conditions." })
  conditionCode!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description:
      "Locale to text, in the Market's supported locales; at most 20 locales and 5,000 " +
      'characters each. May be empty. Handling, attestation, tags, seller and status are never ' +
      'accepted: the seller comes from the session and the Offer starts as a draft.',
  })
  description!: Record<string, string>;
}

export class OwnOfferCreated {
  @ApiProperty({ format: 'uuid', description: 'The new draft Offer. A UUID v7.' })
  offerId!: string;
}

export class OwnOfferEditRequest {
  @ApiProperty({
    description: "The seller's own SKU, unique among the seller's open Offers (CAT-10).",
  })
  sellerSku!: string;

  @ApiProperty({ description: "One of the Market's catalog.conditions." })
  conditionCode!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description:
      "The whole description: locale to text, in the Market's supported locales; at most 20 " +
      'locales and 5,000 characters each. May be empty. Handling, attestation, tags, seller and ' +
      'status are never accepted. An Offer waiting for review or needing changes returns to draft.',
  })
  description!: Record<string, string>;

  @ApiProperty({
    required: false,
    description:
      'Live Offer with a held change (slice 2c): true sets the held change aside and judges ' +
      'this request alone; without it a watched change is offer.change-pending.',
  })
  replacePending?: boolean;
}

export class OwnOfferEdited {
  @ApiProperty({
    type: [String],
    description:
      'Field ids that changed (sellerSku, conditionCode, description); empty when the form ' +
      'matched what was stored. A held description is not among them.',
  })
  changedFields!: string[];

  @ApiProperty({
    description:
      'False when the review policy held the watched part of the request on a live Offer ' +
      '(slice 2c); the rest of the request applied.',
  })
  applied!: boolean;

  @ApiProperty({
    required: false,
    format: 'uuid',
    description: 'The held change, when applied is false.',
  })
  pendingChangeId?: string;

  @ApiProperty({
    required: false,
    enum: SELLER_REVIEW_REASONS,
    isArray: true,
    description:
      'Why the change is held, when applied is false: certificate-badge, handling or ' +
      'contact-text, and held-for-review for every other reason.',
  })
  reasons?: string[];
}

export class OwnOfferSellUnitChangeRequest {
  @ApiProperty({ format: 'uuid', description: "A non-retired variant of the Offer's product." })
  variantId!: string;

  @ApiProperty({
    required: false,
    nullable: true,
    description:
      "The seller's SKU for this sell unit: 1 to 64 printable ASCII characters, no space; unique " +
      "among the seller's variant SKUs and Offer SKUs. null clears it. Left out keeps it.",
  })
  variantSku?: string | null;

  @ApiProperty({
    required: false,
    description:
      'false takes this sell unit off sale (cart, search, product page) without retiring the ' +
      'variant; true puts it back. Left out keeps it. At least one unit must keep selling.',
  })
  selling?: boolean;
}

export class OwnOfferSetSellUnitsRequest {
  @ApiProperty({
    type: [OwnOfferSellUnitChangeRequest],
    description: 'Up to 100 changes, each naming a different variant and at least one field.',
  })
  units!: OwnOfferSellUnitChangeRequest[];
}

export class OwnOfferSellUnitsSet {
  @ApiProperty({
    type: [String],
    description: 'Variant ids whose SKU or switch changed; empty when nothing differed.',
  })
  changedVariantIds!: string[];
}

export class OwnOfferSellUnitView {
  @ApiProperty({ format: 'uuid' }) variantId!: string;
  @ApiProperty({ description: 'The number of the variant within its product.' })
  variantNo!: number;
  @ApiProperty({ description: 'The variant code: {productCode}-{nn}.' }) variantCode!: string;
  @ApiProperty({ enum: ['proposed', 'published'] }) state!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "The published variant label in the Market's default locale, else null.",
  })
  label!: string | null;
  @ApiProperty() selling!: boolean;
  @ApiProperty({ nullable: true, type: String }) variantSku!: string | null;
  @ApiProperty({
    description:
      'The SKU exports and invoices show: the variant SKU, else the Offer SKU and the variant number, e.g. RICE-2.',
  })
  displaySku!: string;
}

export class OwnOfferSellUnitsView {
  @ApiProperty({ enum: ['PLATFORM', 'SELLER'] }) productScope!: string;
  @ApiProperty() sellerSku!: string;
  @ApiProperty({
    type: [OwnOfferSellUnitView],
    description: 'The non-retired variants of the product, ordered by variant number.',
  })
  units!: OwnOfferSellUnitView[];
}

export class OwnOfferSetHandlingRequest {
  @ApiProperty({
    enum: ['SEALED_ORIGINAL', 'REPACKED', 'PREPARED', 'FRESH'],
    description:
      'How the goods are handled. Needed before the Offer can be submitted. An Offer waiting ' +
      'for review or needing changes returns to draft.',
  })
  handling!: string;

  @ApiProperty({
    required: false,
    description:
      'Live Offer with a held change (slice 2c): true sets the held change aside and judges ' +
      'this request alone; without it a watched change is offer.change-pending.',
  })
  replacePending?: boolean;
}

export class OwnOfferHandlingSet {
  @ApiProperty({
    type: [String],
    description:
      "['handling'] when the value changed, ['handling', 'attestation'] when a change away from " +
      'SEALED_ORIGINAL also withdrew the attestation; empty when the Offer already held it or ' +
      'the change is held.',
  })
  changedFields!: string[];

  @ApiProperty({
    description:
      'False when the review policy held the watched part of the request on a live Offer ' +
      '(slice 2c); the rest of the request applied.',
  })
  applied!: boolean;

  @ApiProperty({
    required: false,
    format: 'uuid',
    description: 'The held change, when applied is false.',
  })
  pendingChangeId?: string;

  @ApiProperty({
    required: false,
    enum: SELLER_REVIEW_REASONS,
    isArray: true,
    description:
      'Why the change is held, when applied is false: certificate-badge, handling or ' +
      'contact-text, and held-for-review for every other reason.',
  })
  reasons?: string[];
}

export class OwnOfferRecordAttestationRequest {
  @ApiProperty({
    description:
      "true records the seller's attestation that the Offer's stock is genuine, sealed and " +
      'unaltered (needed for a manufacturer-certified badge; the handling must be ' +
      'SEALED_ORIGINAL); false withdraws it. Who and when come from the session and the clock, ' +
      'never from the request.',
  })
  attested!: boolean;
}

export class OwnOfferAttestationRecorded {
  @ApiProperty({
    type: [String],
    description: "['attestation'] when the record changed; empty when the Offer already held it.",
  })
  changedFields!: string[];

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'When the recorded attestation was made (the first record is kept); null when none.',
  })
  attestationRecordedAt!: string | null;
}

export class OwnOfferSubmitted {
  @ApiProperty({
    description: 'True when the Offer is published at once; false when it waits for review.',
  })
  published!: boolean;
}

export class OwnOfferSubmitPreviewed {
  @ApiProperty({
    enum: ['publish', 'review'],
    description:
      'publish: as things stand the Offer goes live at the submit; review: it waits for a check. ' +
      'Not a promise: the submit decides again.',
  })
  outcome!: 'publish' | 'review';

  @ApiProperty({
    type: [String],
    enum: ['certificate-badge', 'handling', 'contact-text', 'held-for-review'],
    description:
      'Empty for publish. The reasons a seller may act on by name; every other reason is the one ' +
      'held-for-review. Never the matched text.',
  })
  reasons!: string[];
}

export class OwnOfferSubmitRequest {
  @ApiProperty({
    required: false,
    type: [String],
    description:
      'Certification type codes to tag at this submit (at most 20, distinct, active types of the ' +
      'Market). Each is asked of certification against the published revision; one not allowed ' +
      'refuses the whole submit (claim.requested-tag-not-allowed, details.tags). The body may be ' +
      'absent. No decision, basis, certificate or status is ever accepted.',
  })
  requestedTags?: string[];
}

export class OwnOfferAddTagRequest {
  @ApiProperty({
    description:
      'A certification type code, an active type of the Market. Only the code: no decision, ' +
      'basis, certificate, issuer or status is accepted (they come from certification).',
  })
  typeCode!: string;

  @ApiProperty({
    required: false,
    description:
      'Live Offer with a held change (slice 2c): true sets the held change aside and judges ' +
      'this request alone; without it a watched change is offer.change-pending.',
  })
  replacePending?: boolean;
}

export class OwnOfferSellWithoutBadgeRequest {
  @ApiProperty({
    enum: [true],
    description:
      'The explicit "sell without this badge" confirmation (catalog design 5.3); must be true. ' +
      'The suspended tag is removed and the Offer is listed again without the badge.',
  })
  confirmSellWithoutBadge!: boolean;
}

export class OwnOfferTagAdded {
  @ApiProperty() typeCode!: string;
  @ApiProperty({
    enum: ['active', 'held'],
    description: 'held: the review policy held the new badge of a live Offer; no tag is written.',
  })
  status!: string;
  @ApiProperty({
    enum: ['SELLER', 'MANUFACTURER'],
    nullable: true,
    type: String,
    description: 'The basis of the tag (CERT-24); null when held.',
  })
  basis!: string | null;

  @ApiProperty({
    description:
      'False when the review policy held the watched part of the request on a live Offer ' +
      '(slice 2c); the rest of the request applied.',
  })
  applied!: boolean;

  @ApiProperty({
    required: false,
    format: 'uuid',
    description: 'The held change, when applied is false.',
  })
  pendingChangeId?: string;

  @ApiProperty({
    required: false,
    enum: SELLER_REVIEW_REASONS,
    isArray: true,
    description:
      'Why the change is held, when applied is false: certificate-badge, handling or ' +
      'contact-text, and held-for-review for every other reason.',
  })
  reasons?: string[];
}

export class OwnProductCreateRequest {
  @ApiProperty({
    description:
      "The product type, one of the Market's catalog.productTypes and one the seller may sell.",
  })
  typeCode!: string;

  @ApiProperty({
    description: "The seller's own SKU, unique among the seller's open Offers (CAT-10).",
  })
  sellerSku!: string;

  @ApiProperty({ description: "One of the Market's catalog.conditions." })
  conditionCode!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description:
      "Locale to text, in the Market's supported locales; at most 20 locales and 5,000 " +
      'characters each. May be empty. It is the Offer description; the product is made with it.',
  })
  description!: Record<string, string>;
}

export class OwnProductCreated {
  @ApiProperty({ format: 'uuid', description: 'The new draft product. A UUID v7.' })
  productId!: string;

  @ApiProperty({ description: '`P` and eight digits.', example: 'P00000001' })
  productCode!: string;

  @ApiProperty({
    type: [String],
    description: "A Simple product's one variant; empty for a Configurable one.",
  })
  variantIds!: string[];

  @ApiProperty({ format: 'uuid', description: "The seller's draft Offer on it. A UUID v7." })
  offerId!: string;
}

export class OwnProductDeleted {
  @ApiProperty({ type: Boolean, enum: [true] })
  deleted!: true;
}

export class OwnProductOwnBrandRequest {
  @ApiProperty({
    type: Boolean,
    description: "Whether the product carries the seller's own brand.",
  })
  ownBrand!: boolean;
}

export class OwnProductOwnBrandSet {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ type: Boolean }) ownBrand!: boolean;
}
