import { OwnOfferChangeViewDto } from './offer-change.dto';
import { ApiProperty } from '@nestjs/swagger';
import { TopicRefBody } from './topic.dto';

// Answers of the seller read routes (catalog design 8.2, 9.2a). Ids, codes and the seller's own
// content only; instants are ISO 8601 strings in UTC.

export class OwnProductListItemView {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ example: 'P00000001' }) productCode!: string;
  @ApiProperty() typeCode!: string;
  @ApiProperty({
    description:
      'draft, unpublished, published, matched or retired (the discarded and withdrawn are not listed).',
  })
  status!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The draft name in the default locale.',
  })
  draftName!: string | null;
  @ApiProperty() hasPublishedRevision!: boolean;
  @ApiProperty() hasPendingRevision!: boolean;
  @ApiProperty({ nullable: true, type: String }) pendingSubmittedAt!: string | null;
  @ApiProperty() lastChangedAt!: string;
  @ApiProperty() createdAt!: string;
}

export class OwnProductList {
  @ApiProperty({ type: [OwnProductListItemView] }) items!: OwnProductListItemView[];
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Send as `afterId` for the next page; null on the last page.',
  })
  nextAfterId!: string | null;
}

export class OwnProductPageItemView extends OwnProductListItemView {
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The name shown: the draft name in the default locale, else the shown revision’s.',
  })
  name!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description:
      'The thumbnail. Serve it with GET catalog/seller/products/{productId}/images/{primaryImageId}/thumb.',
  })
  primaryImageId!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) categoryId!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The first category, in the Market default locale.',
  })
  categoryName!: string | null;
  @ApiProperty({ description: 'The seller’s own Offers on the product that are not deleted.' })
  offerCount!: number;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'Set while the product is paused; it stays in the live view.',
  })
  pausedAt!: string | null;
}

export class OwnProductViewCountsDto {
  @ApiProperty() all!: number;
  @ApiProperty() drafts!: number;
  @ApiProperty() live!: number;
  @ApiProperty() inactive!: number;
  @ApiProperty() inReview!: number;
}

export class OwnProductPageList {
  @ApiProperty({ type: [OwnProductPageItemView] }) items!: OwnProductPageItemView[];
  @ApiProperty({ description: 'Products matching the view and the filters, over all pages.' })
  total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({
    type: OwnProductViewCountsDto,
    description: 'Per tab, for the same search and filters.',
  })
  counts!: OwnProductViewCountsDto;
}

export class OwnRevisionViewDto {
  @ApiProperty({ format: 'uuid' }) revisionId!: string;
  @ApiProperty() revisionNo!: number;
  @ApiProperty() submittedAt!: string;
  @ApiProperty({ enum: ['seller', 'admin'] }) authorKind!: string;
  @ApiProperty() sensitive!: boolean;
  @ApiProperty({ type: [String] }) sensitiveReasons!: string[];
  @ApiProperty({ type: 'object', additionalProperties: true, description: 'The frozen content.' })
  content!: Record<string, unknown>;
}

/** A value the form offers in place of a stored one its field no longer reads (core group phase 3). */
export class ValueSuggestionView {
  @ApiProperty({ description: 'The attribute code, e.g. `country-of-origin`.' }) code!: string;
  @ApiProperty({ description: 'The stored text the suggestion was made from.' }) from!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "The value of the field's list it stands for, e.g. `au`; null when the text names none " +
      '(the form clears the field, as a value off the list is refused at submit).',
  })
  value!: string | null;
}

export class DescriptionOfferView {
  @ApiProperty({ description: 'The locale of the product description, one of the Market locales.' })
  locale!: string;
  @ApiProperty({ description: 'The text of the retired `description` attribute in that locale.' })
  text!: string;
  @ApiProperty({
    enum: ['fill', 'differs'],
    description:
      '`fill`: the product description is empty and the form puts this text in; `differs`: the ' +
      'product description holds another text and the form shows this one beside it.',
  })
  kind!: 'fill' | 'differs';
}

export class OwnWorkingCopyView {
  @ApiProperty({ type: 'object', additionalProperties: true }) content!: Record<string, unknown>;
  @ApiProperty() lastSavedAt!: string;
  @ApiProperty({ nullable: true, type: String }) baseRevisionId!: string | null;
}

export class OwnVariantView {
  @ApiProperty({ format: 'uuid' }) variantId!: string;
  @ApiProperty({ description: 'proposed, published or retired.' }) state!: string;
  @ApiProperty({ description: 'The variant code, `{productCode}-{nn}` (design 2, M-7).' })
  variantCode!: string;
}

const LOCALE_MAP = { type: 'object', additionalProperties: { type: 'string' } } as const;

export class OwnFormOption {
  @ApiProperty() code!: string;
  @ApiProperty(LOCALE_MAP) labels!: Record<string, string>;
}

export class OwnFormBounds {
  @ApiProperty({ required: false }) maxLength?: number;
  @ApiProperty({ required: false }) min?: number;
  @ApiProperty({ required: false }) max?: number;
}

export class OwnFormMeasure {
  @ApiProperty({ enum: ['mass', 'volume', 'length', 'count'] }) dimension!: string;
  @ApiProperty({ type: [String], description: 'Unit codes the seller may pick.' }) units!: string[];
  @ApiProperty() defaultUnit!: string;
  @ApiProperty({ description: 'Decimal places the seller may type in the unit picked.' })
  decimals!: number;
}

export class OwnFormUnit {
  @ApiProperty() code!: string;
  @ApiProperty(LOCALE_MAP) labels!: Record<string, string>;
}

export class OwnFormField {
  @ApiProperty() code!: string;
  @ApiProperty({
    description:
      'text, long-text, integer, decimal, boolean, select, multi-select, date or measure.',
  })
  dataType!: string;
  @ApiProperty() localizable!: boolean;
  @ApiProperty() required!: boolean;
  @ApiProperty() isVariantOption!: boolean;
  @ApiProperty({ type: OwnFormBounds }) bounds!: OwnFormBounds;
  @ApiProperty({
    type: OwnFormMeasure,
    required: false,
    description:
      'A measure field only. Min and max in bounds are in base units (g, ml, mm, count).',
  })
  measure?: OwnFormMeasure;
  @ApiProperty(LOCALE_MAP) names!: Record<string, string>;
  @ApiProperty({ type: [OwnFormOption] }) options!: OwnFormOption[];
}

export class OwnFormCategory {
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) parentId!: string | null;
  @ApiProperty(LOCALE_MAP) names!: Record<string, string>;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The tax category a new product with this main category starts with; null: it must be ' +
      'chosen. Another choice needs `taxReason` in the draft (10 to 500 characters).',
  })
  taxCategoryCode!: string | null;
}

export class OwnTaxCategory {
  @ApiProperty() code!: string;
  @ApiProperty({
    description:
      "The message key the panels show the category by, from the Market's configuration.",
  })
  labelKey!: string;
}

export class OwnProductForm {
  @ApiProperty({ type: [OwnTaxCategory] }) taxCategories!: OwnTaxCategory[];
  @ApiProperty({
    type: [OwnFormUnit],
    description:
      "The Market's units with a label per locale (a measure field names units by code).",
  })
  units!: OwnFormUnit[];
  @ApiProperty({ type: [OwnFormField], description: 'The fields of the product family.' })
  fields!: OwnFormField[];
  @ApiProperty({ type: [OwnFormCategory], description: 'Active platform categories.' })
  categories!: OwnFormCategory[];
}

export class OwnChangeRequestView {
  @ApiProperty({ format: 'uuid' }) revisionId!: string;
  @ApiProperty() revisionNo!: number;
  @ApiProperty({ description: 'A reason code of the Market list; the panel words it.' })
  reasonCode!: string;
  @ApiProperty({ description: 'ISO instant.' }) decidedAt!: string;
}

export class OwnSuggestionView {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'The code of the field the value was suggested for.' })
  attributeCode!: string;
  @ApiProperty({ description: "The seller's own text. Show as plain text." }) label!: string;
  @ApiProperty({ enum: ['open', 'approved', 'mapped', 'rejected'] }) status!: string;
  @ApiProperty({ nullable: true, type: String, description: 'The value added or chosen.' })
  optionCode!: string | null;
  @ApiProperty({ nullable: true, type: String, description: "The reviewer's words (rejected)." })
  rejectReason!: string | null;
  @ApiProperty({ description: 'ISO instant.' }) createdAt!: string;
}

export class OwnProductView {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty() productCode!: string;
  @ApiProperty() typeCode!: string;
  @ApiProperty() familyCode!: string;
  @ApiProperty({ description: 'single (one fixed variant) or configurable.' })
  variantModel!: string;
  @ApiProperty() status!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "When an admin paused the product (ISO 8601, UTC); the seller's offers are off sale. Null when not paused.",
  })
  pausedAt!: string | null;
  @ApiProperty({
    description:
      'The seller marked the product as carrying their own brand (it lets them propose a brand).',
  })
  ownBrand!: boolean;
  @ApiProperty({ type: [OwnVariantView] }) variants!: OwnVariantView[];
  @ApiProperty({ description: "The Market's cap on non-retired variants." }) maxVariants!: number;
  @ApiProperty({ description: "The Market's cap on the options a product varies on (1 or 2)." })
  maxAxes!: number;
  @ApiProperty({ description: 'The product version, to send back with Add sizes.' })
  version!: number;
  @ApiProperty({
    type: [String],
    description: 'Changes the Market sends to review, plus `images` (always).',
  })
  sensitiveFields!: string[];
  @ApiProperty() lastChangedAt!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ nullable: true, type: String }) pendingSubmittedAt!: string | null;
  @ApiProperty({ type: OwnProductForm }) form!: OwnProductForm;
  @ApiProperty({ nullable: true, type: OwnWorkingCopyView })
  workingCopy!: OwnWorkingCopyView | null;
  @ApiProperty({ nullable: true, type: OwnRevisionViewDto }) published!: OwnRevisionViewDto | null;
  @ApiProperty({
    type: [ValueSuggestionView],
    description:
      'Values the form offers in place of stored ones its fields no longer read (a free-text ' +
      'country of origin as a value of the country list), from the draft or else the published ' +
      'revision. Nothing is written until a save.',
  })
  valueSuggestions!: ValueSuggestionView[];
  @ApiProperty({
    type: [DescriptionOfferView],
    description:
      'The retired `description` attribute (core group phase 3): its stored text per locale, ' +
      'offered for the product description. A submit drops the old value; nothing is written ' +
      'until a save.',
  })
  descriptionOffers!: DescriptionOfferView[];
  @ApiProperty({ nullable: true, type: OwnRevisionViewDto }) pending!: OwnRevisionViewDto | null;
  @ApiProperty({
    nullable: true,
    type: OwnChangeRequestView,
    description:
      'The reviewer sent the newest revision back; null when it was not (a newer submit clears it).',
  })
  changeRequest!: OwnChangeRequestView | null;
  @ApiProperty({
    type: [OwnSuggestionView],
    description:
      'Value suggestions for this product, newest first. An open one keeps its field empty ' +
      '(a required field then holds back the submit: attribute.suggestion-pending).',
  })
  suggestions!: OwnSuggestionView[];
  @ApiProperty({
    type: [TopicRefBody],
    description:
      'The topics named by the draft, the published and the pending revision (`topicIds`), each ' +
      'once. A topic that no longer exists is absent.',
  })
  topicRefs!: TopicRefBody[];
}

export class OwnOfferProductLabel {
  @ApiProperty({ nullable: true, type: String }) productCode!: string | null;
  @ApiProperty({ nullable: true, type: String }) typeCode!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Published name, default locale.' })
  name!: string | null;
  @ApiProperty({
    nullable: true,
    enum: ['PLATFORM', 'SELLER'],
    description: 'Which route serves the thumbnail; null when the product was not found.',
  })
  scope!: 'PLATFORM' | 'SELLER' | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description:
      'The first clean photo of the published revision. A PLATFORM product: GET ' +
      'catalog/public-images/{market}/{productId}/{primaryImageId}/thumb; a SELLER product: GET ' +
      'catalog/seller/products/{productId}/images/{primaryImageId}/thumb.',
  })
  primaryImageId!: string | null;
}

export class OwnOfferTagBadgeIssuer {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() displayName!: string;
}

export class OwnOfferTagBadge {
  @ApiProperty() typeCode!: string;
  @ApiProperty({ format: 'uuid', description: 'Texts and icon of the badge come from it.' })
  typeRevisionId!: string;
  @ApiProperty({ enum: ['SELLER', 'MANUFACTURER'] }) basis!: string;
  @ApiProperty() sellerClaim!: boolean;
  @ApiProperty({ type: OwnOfferTagBadgeIssuer, nullable: true })
  issuer!: OwnOfferTagBadgeIssuer | null;
  @ApiProperty({ nullable: true, type: String, description: 'YYYY-MM-DD in validUntilZone.' })
  validUntilLocalDate!: string | null;
  @ApiProperty({ nullable: true, type: String }) validUntilZone!: string | null;
  @ApiProperty() verifiedWithIssuer!: boolean;
  @ApiProperty({ enum: [true] }) reviewedByPlatform!: boolean;
}

export class OwnOfferTagView {
  @ApiProperty() typeCode!: string;
  @ApiProperty({
    enum: ['pending-publish', 'active', 'rechecking', 'suspended'],
    description:
      'pending-publish: checked at submit, confirmed at publish (no badge); suspended: the ' +
      'Offer is off sale for it, see reasonCode.',
  })
  status!: string;
  @ApiProperty({
    nullable: true,
    enum: ['SELLER', 'MANUFACTURER'],
    description: 'The basis of the last allowed decision (CERT-24).',
  })
  basis!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The last ClaimReason code (CUX 3.7 words come from it).',
  })
  reasonCode!: string | null;
  @ApiProperty({
    type: OwnOfferTagBadge,
    nullable: true,
    description: 'The display copy of the badge, only while active; never an authorisation.',
  })
  badge!: OwnOfferTagBadge | null;
}

export class OwnOfferSellUnitDto {
  @ApiProperty({ format: 'uuid' }) variantId!: string;
  @ApiProperty({ nullable: true, type: String }) variantSku!: string | null;
  @ApiProperty() selling!: boolean;
}

export class OwnOfferTakeDownDto {
  @ApiProperty({
    description:
      'The reason code the reviewer gave (content-unclear, description-claim, sku-or-condition, ' +
      'handling-unclear or other).',
  })
  reasonCode!: string;
  @ApiProperty() at!: string;
}

export class OwnOfferViewDto {
  @ApiProperty({ format: 'uuid' }) offerId!: string;
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ type: OwnOfferProductLabel }) product!: OwnOfferProductLabel;
  @ApiProperty() sellerSku!: string;
  @ApiProperty() conditionCode!: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  description!: Record<string, string>;
  @ApiProperty({
    description: 'draft, pending-first-publish, changes-needed or published.',
  })
  status!: string;
  @ApiProperty() listed!: boolean;
  @ApiProperty({ type: [String] }) offSaleCauses!: string[];
  @ApiProperty({ nullable: true, type: String }) handling!: string | null;
  @ApiProperty() attestationRecorded!: boolean;
  @ApiProperty({ nullable: true, type: String }) submittedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) firstPublishedAt!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty() version!: number;
  @ApiProperty({
    type: [OwnOfferTagView],
    required: false,
    description: 'The open tags of the Offer; on the single-Offer read only.',
  })
  tags?: OwnOfferTagView[];
  @ApiProperty({
    type: [OwnOfferSellUnitDto],
    required: false,
    description:
      'The stored sell-unit rows (variant SKU, selling switch); a variant with no row sells and ' +
      'has no SKU. On the single-Offer read only.',
  })
  sellUnits?: OwnOfferSellUnitDto[];
  @ApiProperty({
    type: OwnOfferChangeViewDto,
    nullable: true,
    required: false,
    description:
      'The latest held change of a live Offer (slice 2c) in any status, with the reviewer note; ' +
      'null when it never had one. On the single-Offer read only.',
  })
  pendingChange?: OwnOfferChangeViewDto | null;
  @ApiProperty({
    type: OwnOfferTakeDownDto,
    nullable: true,
    required: false,
    description:
      'Slice 7: set while the Offer is off sale after an admin take-down of a once-published ' +
      'Offer (status changes-needed and firstPublishedAt set); null otherwise. Reason code and ' +
      'time only: never the admin note, misconduct or sampling facts. Single-Offer read only.',
  })
  takeDown?: OwnOfferTakeDownDto | null;
}

export class OwnOfferStatusCounts {
  @ApiProperty() draft!: number;
  @ApiProperty() pendingFirstPublish!: number;
  @ApiProperty() changesNeeded!: number;
  @ApiProperty() published!: number;
  @ApiProperty({ required: false, description: 'List mode: the sum of the four.' }) all?: number;
}

/** One row of the Offer list in list mode: the Offer with the row actions the caller may run. */
export class OwnOfferListItemDto extends OwnOfferViewDto {
  @ApiProperty({
    type: [String],
    enum: ['open', 'edit', 'submit', 'delete'],
    required: false,
    description:
      'List mode only: the row Actions menu, in menu order, from the caller’s permissions and the ' +
      'Offer’s status. The action checks its key again when it runs.',
  })
  actions?: string[];
}

export class OwnOfferList {
  @ApiProperty({ type: [OwnOfferListItemDto] }) items!: OwnOfferListItemDto[];
  @ApiProperty({
    nullable: true,
    type: String,
    required: false,
    description: 'Keyset mode: send as `afterId` for the next page; null on the last page.',
  })
  nextAfterId?: string | null;
  @ApiProperty({
    type: OwnOfferStatusCounts,
    description:
      "The seller's Offers per status (deleted left out). Keyset mode: whatever the page. List " +
      'mode: for the same search and on-sale filter, with `all` their sum.',
  })
  counts!: OwnOfferStatusCounts;
  @ApiProperty({
    type: Number,
    nullable: true,
    required: false,
    description: 'List mode `pages`: the Offers matching, over all pages; null in `prev-next`.',
  })
  total?: number | null;
  @ApiProperty({ type: Number, required: false, description: 'List mode: this page, from 1.' })
  page?: number;
  @ApiProperty({ type: Number, required: false, description: 'List mode: rows per page.' })
  pageSize?: number;
  @ApiProperty({ type: String, enum: ['pages', 'prev-next'], required: false })
  paging?: 'pages' | 'prev-next';
  @ApiProperty({ type: Boolean, required: false, description: 'List mode: a next page exists.' })
  hasNext?: boolean;
}

export class OwnProductOptionsLocales {
  @ApiProperty() default!: string;
  @ApiProperty({ type: [String] }) supported!: string[];
}

export class ProductsBeforeApproval {
  @ApiProperty({ description: 'The products the seller holds that are not deleted.' })
  products!: number;
  @ApiProperty({ description: 'The most it may hold until the approval.' })
  maxProducts!: number;
}

export class OwnProductOptions {
  @ApiProperty({
    type: [String],
    description:
      'The product types the Market offers. Not yet narrowed to what the seller may sell: a create with a type the seller may not sell answers 422 type.not-allowed.',
  })
  productTypes!: string[];
  @ApiProperty({ type: [String], description: 'The condition codes an Offer may carry.' })
  conditions!: string[];
  @ApiProperty({ type: OwnProductOptionsLocales })
  locales!: OwnProductOptionsLocales;
  @ApiProperty({
    type: [OwnTaxCategory],
    description: "The Market's tax categories with the label key each is shown by.",
  })
  taxCategories!: OwnTaxCategory[];
  @ApiProperty({
    type: [OwnFormCategory],
    description:
      'The active platform categories a product may be filed under, as `form.categories` of the product read lists them (the list does not depend on the product).',
  })
  categories!: OwnFormCategory[];
  @ApiProperty({
    description:
      'False when the Market does not let sellers create products (the form should not open).',
  })
  sellerCanCreateProduct!: boolean;
  @ApiProperty({
    type: ProductsBeforeApproval,
    nullable: true,
    description:
      'Set while the seller may prepare products before its application is approved; null for every other seller, approved ones included.',
  })
  beforeApproval!: ProductsBeforeApproval | null;
  @ApiProperty({ type: [String], description: 'Statuses a seller sees on products in lists.' })
  productStatuses!: string[];
  @ApiProperty({ type: [String], description: 'Statuses a seller sees on Offers in lists.' })
  offerStatuses!: string[];
}

export class PlatformSearchItemView {
  @ApiProperty() productId!: string;
  @ApiProperty() productCode!: string;
  @ApiProperty({ nullable: true, type: String }) name!: string | null;
  @ApiProperty({ nullable: true, type: String }) brandName!: string | null;
  @ApiProperty({ nullable: true, type: String }) categoryId!: string | null;
  @ApiProperty({ nullable: true, type: String }) categoryName!: string | null;
  @ApiProperty({ description: 'The sizes of the product.' }) variantCount!: number;
  @ApiProperty({ description: 'The seller already has a live Offer on this product.' })
  alreadySelling!: boolean;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description:
      'The first clean photo of the published revision. Serve it with GET ' +
      'catalog/public-images/{market}/{productId}/{primaryImageId}/thumb.',
  })
  primaryImageId!: string | null;
}

export class PlatformSearchBarcodeResultView {
  @ApiProperty() input!: string;
  @ApiProperty({
    enum: ['found', 'already-selling', 'not-allowed', 'not-found', 'invalid'],
  })
  status!: string;
  @ApiProperty({ nullable: true, type: PlatformSearchItemView })
  product!: PlatformSearchItemView | null;
}

export class PlatformSearchPage {
  @ApiProperty({ type: [PlatformSearchItemView] }) items!: PlatformSearchItemView[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ nullable: true, enum: ['no-activity'], type: String }) notice!: string | null;
  @ApiProperty({ type: [PlatformSearchBarcodeResultView] })
  barcodeResults!: PlatformSearchBarcodeResultView[];
}
