import type {
  AttributeDefinitionState,
  AttributeDisplaySettings,
  AttributeOption,
} from './attribute-definition';
import type { AttributeFamilyState, FamilyAttribute, FamilyGroup } from './attribute-family';
import type { OfferState } from './offer';
import type { CategorySeo, CategoryText } from './category-edit';
import type { CategoryName, PlatformCategoryState } from './platform-category';
import type { RevisionContent, RevisionText, RevisionVariantContent } from './revision-content';
import type { TopicContent, TopicState, TopicTerm } from './topic';
import type { ShelfText } from './seller-category';

/**
 * The claim-checked fields (catalog design 6.2, AC 21): every customer- or search-visible text
 * field of the content types that exist today, and the default-deny that keeps it complete. A
 * field id names a place a claim text can sit; the matcher is called on exactly these.
 *
 * Fields of a later slice (image alt text, URL key, seller category names and
 * descriptions, proposal texts, SEO and brand fields) join this list in the slice that adds the
 * content type, in the same change as the type.
 */
export const CLAIM_CHECKED_FIELD_IDS = [
  'attribute-definition.help-text',
  'attribute-definition.name',
  'attribute-definition.option-label',
  'feature-set.group-name',
  'feature-set.name',
  'offer.description',
  'platform-category.keyword',
  'platform-category.name',
  'platform-category.seo-description',
  'platform-category.seo-title',
  'platform-category.short-description',
  'platform-category.slug',
  'product.attribute-text-value',
  'product.description',
  'product.name',
  'product.short-description',
  'product.variant-label',
  'seller-category.description',
  'seller-category.name',
  'topic.intro',
  'topic.slug',
  'topic.term',
] as const;
export type ClaimCheckedFieldId = (typeof CLAIM_CHECKED_FIELD_IDS)[number];

export function isClaimCheckedFieldId(value: unknown): value is ClaimCheckedFieldId {
  return (
    typeof value === 'string' && (CLAIM_CHECKED_FIELD_IDS as readonly string[]).includes(value)
  );
}

/** Why a field is not matched: it holds no seller- or admin-written text a customer reads. */
export type ExemptReason =
  | 'identifier'
  | 'internal-code'
  | 'number'
  | 'timestamp'
  | 'reference'
  /** Read by administrators only (an internal note); never shown to a seller or a customer. */
  | 'admin-only'
  /** Written for Mondapac's reviewer: read by the author's own shop and administrators, never by a customer. */
  | 'review-note';

/**
 * What a content type's key is: a checked text field, an exempt one with its reason, or a nested
 * content type that has its own table below.
 */
export type FieldDisposition =
  | { readonly checked: ClaimCheckedFieldId }
  | { readonly exempt: ExemptReason }
  | { readonly nested: string };

const exempt = (reason: ExemptReason): FieldDisposition => ({ exempt: reason });
const checked = (field: ClaimCheckedFieldId): FieldDisposition => ({ checked: field });
const nested = (table: string): FieldDisposition => ({ nested: table });

// Each table is a `Record` over the keys of its content type, so a new key is a compile error
// until it is classified here: a field is checked by default or named exempt by a person.

export const REVISION_TEXT_FIELDS: Record<keyof RevisionText, FieldDisposition> = {
  name: checked('product.name'),
  shortDescription: checked('product.short-description'),
  description: checked('product.description'),
};

export const REVISION_VARIANT_FIELDS: Record<keyof RevisionVariantContent, FieldDisposition> = {
  variantId: exempt('identifier'),
  position: exempt('number'),
  optionKey: exempt('internal-code'),
  // Attribute code to option code: the codes are internal, the labels live on the definition.
  optionValues: exempt('internal-code'),
  labels: checked('product.variant-label'),
  // Digits only (check digit validated at the freeze), a number, or ids of the revision's images.
  gtin: exempt('identifier'),
  shippingWeightGrams: exempt('number'),
  shippingLengthMm: exempt('number'),
  shippingWidthMm: exempt('number'),
  shippingHeightMm: exempt('number'),
  // A number and a unit code from the kernel's fixed list (core group phase 2); no free text.
  netQuantity: exempt('number'),
  imageIds: exempt('reference'),
};

export const REVISION_CONTENT_FIELDS: Record<keyof RevisionContent, FieldDisposition> = {
  texts: nested('REVISION_TEXT_FIELDS'),
  categoryIds: exempt('reference'),
  // Ids of curated topics; the names were claim-checked when the admin wrote them (T1).
  topicIds: exempt('reference'),
  taxCategoryCode: exempt('internal-code'),
  // Why the tax category differs from the category's (tax section PR 1.4).
  taxReason: exempt('review-note'),
  // Codes from the kernel's fixed lists (core group phase 1); no free text.
  storageTemperature: exempt('internal-code'),
  dangerousGoods: exempt('internal-code'),
  attributeValues: checked('product.attribute-text-value'),
  variants: nested('REVISION_VARIANT_FIELDS'),
  imageIds: exempt('reference'),
  schemaRef: exempt('reference'),
  contentSchemaVersion: exempt('number'),
};

export const ATTRIBUTE_OPTION_FIELDS: Record<keyof AttributeOption, FieldDisposition> = {
  code: exempt('internal-code'),
  labels: checked('attribute-definition.option-label'),
  active: exempt('internal-code'),
  position: exempt('number'),
  mergedInto: exempt('internal-code'),
};

export const ATTRIBUTE_DISPLAY_FIELDS: Record<keyof AttributeDisplaySettings, FieldDisposition> = {
  // Shown to sellers next to the field, so checked like the name (attributes A2).
  helpText: checked('attribute-definition.help-text'),
  showOnProductPage: exempt('internal-code'),
  searchable: exempt('internal-code'),
  canBeFilter: exempt('internal-code'),
  internalNote: exempt('admin-only'),
  position: exempt('number'),
};

export const ATTRIBUTE_DEFINITION_FIELDS: Record<keyof AttributeDefinitionState, FieldDisposition> =
  {
    id: exempt('identifier'),
    marketId: exempt('identifier'),
    code: exempt('internal-code'),
    dataType: exempt('internal-code'),
    localizable: exempt('internal-code'),
    status: exempt('internal-code'),
    createdByKind: exempt('internal-code'),
    revisionId: exempt('identifier'),
    revisionNo: exempt('number'),
    material: exempt('internal-code'),
    isVariantOption: exempt('internal-code'),
    bounds: exempt('number'),
    names: checked('attribute-definition.name'),
    options: nested('ATTRIBUTE_OPTION_FIELDS'),
    display: nested('ATTRIBUTE_DISPLAY_FIELDS'),
    version: exempt('number'),
    createdAt: exempt('timestamp'),
    revisedAt: exempt('timestamp'),
  };

export const CATEGORY_NAME_FIELDS: Record<keyof CategoryName, FieldDisposition> = {
  locale: exempt('internal-code'),
  name: checked('platform-category.name'),
  shortDescription: checked('platform-category.short-description'),
  keywords: checked('platform-category.keyword'),
};

export const CATEGORY_TEXT_FIELDS: Record<keyof CategoryText, FieldDisposition> = {
  locale: exempt('internal-code'),
  name: checked('platform-category.name'),
  shortDescription: checked('platform-category.short-description'),
  keywords: checked('platform-category.keyword'),
};

/** A seller shelf's and a proposal's names (categories C9a): shown on the seller's shop page. */
export const SHELF_TEXT_FIELDS: Record<keyof ShelfText, FieldDisposition> = {
  locale: exempt('internal-code'),
  name: checked('seller-category.name'),
  description: checked('seller-category.description'),
};

export const CATEGORY_SEO_FIELDS: Record<keyof CategorySeo, FieldDisposition> = {
  title: checked('platform-category.seo-title'),
  description: checked('platform-category.seo-description'),
  noindex: exempt('internal-code'),
};

export const PLATFORM_CATEGORY_FIELDS: Record<keyof PlatformCategoryState, FieldDisposition> = {
  id: exempt('identifier'),
  marketId: exempt('identifier'),
  parentId: exempt('reference'),
  verticalRootCode: exempt('internal-code'),
  // The slug is shown in the address, so it is a customer-visible text.
  slug: checked('platform-category.slug'),
  status: exempt('internal-code'),
  createdByKind: exempt('internal-code'),
  revisionId: exempt('identifier'),
  revisionNo: exempt('number'),
  names: nested('CATEGORY_NAME_FIELDS'),
  version: exempt('number'),
  createdAt: exempt('timestamp'),
};

export const OFFER_FIELDS: Record<keyof OfferState, FieldDisposition> = {
  id: exempt('identifier'),
  marketId: exempt('identifier'),
  sellerId: exempt('identifier'),
  productId: exempt('identifier'),
  // A seller's own code, shown to the seller only (CAT-10); a customer never reads it.
  sellerSku: exempt('internal-code'),
  conditionCode: exempt('internal-code'),
  // Locale to text, written by the seller and read by customers.
  description: checked('offer.description'),
  handling: exempt('internal-code'),
  attestationRecordedAt: exempt('timestamp'),
  attestationAccountId: exempt('identifier'),
  status: exempt('internal-code'),
  offSaleCauses: exempt('internal-code'),
  listed: exempt('internal-code'),
  submittedAt: exempt('timestamp'),
  firstPublishedAt: exempt('timestamp'),
  deletedAt: exempt('timestamp'),
  version: exempt('number'),
  createdAt: exempt('timestamp'),
};

export const FAMILY_ATTRIBUTE_FIELDS: Record<keyof FamilyAttribute, FieldDisposition> = {
  code: exempt('internal-code'),
  required: exempt('internal-code'),
  isVariantOption: exempt('internal-code'),
  level: exempt('internal-code'),
};

export const FAMILY_GROUP_FIELDS: Record<keyof FamilyGroup, FieldDisposition> = {
  groupCode: exempt('internal-code'),
  // The group heading on the seller form (attributes A4), in every locale.
  names: checked('feature-set.group-name'),
  attributes: nested('FAMILY_ATTRIBUTE_FIELDS'),
};

export const FEATURE_SET_FIELDS: Record<keyof AttributeFamilyState, FieldDisposition> = {
  id: exempt('identifier'),
  marketId: exempt('identifier'),
  code: exempt('internal-code'),
  status: exempt('internal-code'),
  createdByKind: exempt('internal-code'),
  revisionId: exempt('identifier'),
  revisionNo: exempt('number'),
  // The feature set's name, shown to admins and in the seller form header (attributes A4).
  names: checked('feature-set.name'),
  groups: nested('FAMILY_GROUP_FIELDS'),
  version: exempt('number'),
  createdAt: exempt('timestamp'),
};

// Topics (product tags package T1): names, synonyms, the intro and the slug are read by buyers on
// the topic page and in search, so every one of them is claim-checked (john 24 Oct: claim words
// are refused). The normalised key is derived from the checked text.
export const TOPIC_TERM_FIELDS: Record<keyof TopicTerm, FieldDisposition> = {
  locale: exempt('internal-code'),
  kind: exempt('internal-code'),
  text: checked('topic.term'),
  key: exempt('internal-code'),
};

export const TOPIC_CONTENT_FIELDS: Record<keyof TopicContent, FieldDisposition> = {
  group: exempt('internal-code'),
  terms: nested('TOPIC_TERM_FIELDS'),
  intro: checked('topic.intro'),
};

export const TOPIC_FIELDS: Record<keyof TopicState, FieldDisposition> = {
  id: exempt('identifier'),
  // The slug is the address of the topic page, so it is a customer-visible text.
  slug: checked('topic.slug'),
  group: exempt('internal-code'),
  status: exempt('internal-code'),
  terms: nested('TOPIC_TERM_FIELDS'),
  intro: checked('topic.intro'),
  createdBy: exempt('identifier'),
  createdAt: exempt('timestamp'),
  updatedAt: exempt('timestamp'),
  version: exempt('number'),
};

/** Every table above by name, so the schema test can walk them and follow `nested`. */
export const FIELD_TABLES: Readonly<Record<string, Readonly<Record<string, FieldDisposition>>>> = {
  REVISION_TEXT_FIELDS,
  REVISION_VARIANT_FIELDS,
  REVISION_CONTENT_FIELDS,
  ATTRIBUTE_OPTION_FIELDS,
  ATTRIBUTE_DISPLAY_FIELDS,
  ATTRIBUTE_DEFINITION_FIELDS,
  FAMILY_ATTRIBUTE_FIELDS,
  FAMILY_GROUP_FIELDS,
  FEATURE_SET_FIELDS,
  CATEGORY_NAME_FIELDS,
  CATEGORY_TEXT_FIELDS,
  CATEGORY_SEO_FIELDS,
  SHELF_TEXT_FIELDS,
  PLATFORM_CATEGORY_FIELDS,
  OFFER_FIELDS,
  TOPIC_TERM_FIELDS,
  TOPIC_CONTENT_FIELDS,
  TOPIC_FIELDS,
};

/**
 * Every exported content type of `domain/` and `contracts/`, classified: it has a field table
 * above, or it holds no text a customer reads (with the reason). A spec scans the sources for
 * exported interfaces and fails on one that is missing here, so a new content type cannot arrive
 * unclassified (AC 21, design 6.2). Codes of families, groups and attributes are internal: no
 * page shows them and none is put in an address.
 */
export const CONTENT_TYPE_CLASSIFICATION: Readonly<
  Record<string, { readonly table: string } | { readonly noCustomerText: string }>
> = {
  BrandContentItem: {
    noCustomerText:
      'the id of a slider or showcase and the internal name admins gave it; read for the merge impact box of the admin panel, never stored by catalog or shown to a customer',
  },
  BrandContentUse: { noCustomerText: 'lists of BrandContentItem and a flag' },
  BrandContentUses: { noCustomerText: 'a port (one read function); no data' },
  BrandContentUsesRegistry: { noCustomerText: 'the binding of the port BrandContentUses; no data' },
  SellUnitState: {
    noCustomerText:
      'a variant id, a printable-ASCII SKU (1 to 64, no space) and a flag; no free text',
  },
  SellUnitChange: { noCustomerText: 'the same fields as SellUnitState, as requested' },
  OfferShippingSafety: {
    noCustomerText: 'two codes from the kernel lists (storage temperature, dangerous goods)',
  },
  FoodFacts: {
    noCustomerText:
      'codes from the kernel lists and numbers read from attribute values; the ingredients text is an attribute value and is claim-checked as one',
  },
  FoodFactsWarning: { noCustomerText: 'a warning code' },
  FoodFactsCheck: { noCustomerText: 'issue and warning codes' },
  ComputedDietThresholds: { noCustomerText: 'three numbers of the Market' },
  FingerprintFacts: {
    noCustomerText:
      'FoodFacts plus the ingredients attribute value, read to fingerprint the facts; never written',
  },
  DietReviewState: {
    noCustomerText:
      'ids, codes, a fingerprint and the admin note (never shown to a buyer or the seller)',
  },
  DietReview: { noCustomerText: 'aggregate class around DietReviewState' },
  DietFactsReviewState: { noCustomerText: 'a flag and a decision code of the queue' },
  DietReport: { noCustomerText: 'ids, a fingerprint, a reason code and an instant; no buyer text' },
  DietReportSummary: { noCustomerText: 'a count and reason codes' },
  FoodPanel: {
    noCustomerText:
      'numbers and the ingredients attribute value read back from a published revision for the buyer; the text is checked where the revision is saved (product.attribute-text-value)',
  },
  FoodVerificationState: {
    noCustomerText: 'ids, a fingerprint, instants, a source code and a version; no food value',
  },
  VocabularyOption: {
    noCustomerText:
      'a copy of an AttributeOption read back for the buyer; the labels are checked where the option is saved',
  },
  FoodVocabularyEntry: { noCustomerText: 'a kernel code and the label of its AttributeOption' },
  FoodVocabularyGroup: { noCustomerText: 'kernel codes' },
  FoodVocabulary: { noCustomerText: 'lists of FoodVocabularyEntry and FoodVocabularyGroup, codes' },
  LabelReadDraft: {
    noCustomerText:
      'a draft read from a label photo for the seller to check; nothing is stored, and the form saves its values through the usual claim-checked product save',
  },
  BarcodeDraft: {
    noCustomerText:
      'a draft from the open product database for the seller to check; nothing is stored, and the form saves its values through the usual claim-checked product save',
  },
  BarcodeSourceAttribution: { noCustomerText: 'fixed database name, licence and a code-built URL' },
  SellUnitOutcome: { noCustomerText: 'lists of SellUnitState' },
  ImportColumn: { noCustomerText: 'fixed header names of the import template' },
  IgnoredColumn: { noCustomerText: 'a header of the file, shown to the admin only' },
  MappedColumns: { noCustomerText: 'column positions' },
  ImportJob: { noCustomerText: 'admin job record: counts, states and a cleaned file label' },
  ImportRowRecord: { noCustomerText: 'admin report row: codes and the title as the admin sent it' },
  CheckEnvironment: { noCustomerText: 'facts of the Market a row is checked against' },
  RowIssue: { noCustomerText: 'issue code with a column and the cell as sent, for the admin only' },
  TaxDefaultSeen: { noCustomerText: "the tax category code a revision's category gave at submit" },
  TaxOfNewRow: {
    noCustomerText: 'tax category code of an import row, and the reason only the reviewer reads',
  },
  ImportPlan: {
    noCustomerText:
      'draft content for the platform save-draft use case, which claim-checks every text itself',
  },
  RowSummary: { noCustomerText: 'the admin report line of a row' },
  CheckedRow: { noCustomerText: 'the admin check result of a row' },
  SellerIgnoredColumn: { noCustomerText: 'a header of the file, shown to the seller only' },
  BracketColumn: { noCustomerText: 'column positions' },
  SellerColumnMap: { noCustomerText: 'column positions of a seller import file' },
  KnownBracketCodes: { noCustomerText: 'attribute codes of the Market family' },
  // The AI description writer: nothing it holds is saved; the draft reaches a field only through
  // the form, whose save is claim-checked like typed text (CAT-41).
  DraftSentence: {
    noCustomerText: 'a guarded draft sentence shown in the modal only, never saved',
  },
  GuardedDraft: { noCustomerText: 'guarded draft sentences and counts, never saved' },
  OfferReviewFacts: { noCustomerText: 'booleans about the seller, product and Market' },
  OfferReviewInput: {
    noCustomerText: 'the review policy input; the description is read, never written or shown',
  },
  OfferEditReviewInput: {
    noCustomerText: 'the edit rules input; the description is read, never written or shown',
  },
  // A held edit of a live Offer (slice 2c): its description was claim-checked at the seller's
  // edit and reaches the Offer only through the approval, which claim-checks it again.
  OfferPendingChangeState: {
    noCustomerText:
      'a held change; its description goes live only through the approval, which claim-checks it',
  },
  OfferPendingChange: {
    noCustomerText:
      'a held change; its description goes live only through the approval, which claim-checks it',
  },
  // Risk-based Offer approval slice 4: the probation counter and the category flags. Counts,
  // instants, ids and booleans; the admin's reason lives in the change logs, never here.
  SellerReviewStandingState: { noCustomerText: 'counts, an epoch, instants and ids; no text' },
  SellerReviewStanding: { noCustomerText: 'counts, an epoch, instants and ids; no text' },
  StandingFacts: { noCustomerText: 'counts and instants of a standing; no text' },
  TrustFlags: { noCustomerText: 'a boolean and an instant of a seller flag' },
  TrustStatus: { noCustomerText: 'a derived status, counts and an instant; no text' },
  FlagSwitch: { noCustomerText: 'a boolean, an instant and an account id' },
  CategoryOfferReviewFlagsState: { noCustomerText: 'booleans, instants and ids of a category' },
  CategoryOfferReviewFlags: { noCustomerText: 'booleans, instants and ids of a category' },
  FlaggedCategory: { noCustomerText: 'a category id and two booleans' },
  CategoryAgeRule: {
    noCustomerText: 'a category id, a region code of the Market and an age number',
  },
  EffectiveAgeRule: {
    noCustomerText: 'a category id, a region code of the Market and an age number',
  },
  AllergenPreset: {
    noCustomerText: 'allergen codes of the Market list, chosen by an admin',
  },
  AllergenPresetRow: {
    noCustomerText: 'a category id, an allergen code and a mark',
  },
  AllergenPresetRefusal: {
    noCustomerText: 'a refusal code and the path and code of each refused field',
  },
  EffectiveAllergenPreset: {
    noCustomerText: 'a category id and allergen codes of the Market list',
  },
  TaxRuleValue: { noCustomerText: 'a choice and a tax category code of the Market' },
  CategoryTaxRule: { noCustomerText: 'a category id, a choice, a code and a version' },
  EffectiveTaxRule: { noCustomerText: 'a tax category code and a category id' },
  TaxRuleRefusal: {
    noCustomerText: 'a refusal code and the path and code of each refused field',
  },
  InheritedTaxChange: { noCustomerText: 'a category id and two tax category codes' },
  // Risk-based Offer approval slice 6: the post-publication review row. Ids, codes, counts and
  // instants; the decision note is an admin's text, shown to admins only, never to a customer.
  OfferPostReviewState: {
    noCustomerText: 'ids, reason codes, a sample percent, instants and an admin-only note',
  },
  OfferPostReview: { noCustomerText: 'aggregate class around OfferPostReviewState' },
  SampleFigures: { noCustomerText: 'a percent and a boolean' },
  OfferPostReviewReferral: { noCustomerText: 'ids and a reason code from pricing' },
  ReviewClearance: { noCustomerText: 'a marker of the review policy or an approval; no text' },
  WriterEvaluationCase: { noCustomerText: 'synthetic evaluation data used in tests' },
  WriterDetail: { noCustomerText: 'form data sent to the writer, never saved by it' },
  WriterRequest: { noCustomerText: 'form data sent to the writer, never saved by it' },
  WriterFieldIssue: { noCustomerText: 'validation path and code' },
  MergeBase: {
    noCustomerText:
      'the stored draft an import row is merged into; saved by the draft save, which checks every text',
  },
  MergeEnvironment: { noCustomerText: 'the default locale' },
  MergedRow: {
    noCustomerText:
      'draft content for the own-import row-save use case, which claim-checks every text itself',
  },
  ExistingOfferFact: {
    noCustomerText: 'ids and option keys of the seller own Offer, for the check',
  },
  ProductGroups: { noCustomerText: 'ids of the categories and brands a product is in' },
  CatalogueProductFact: { noCustomerText: 'ids and the type code of a catalogue product' },
  SellerCheckFacts: {
    noCustomerText: 'facts the seller import check reads about the seller own Offers',
  },
  SellerCheckEnvironment: {
    noCustomerText: 'facts of the Market a seller import row is checked against',
  },
  SellerRowIssue: {
    noCustomerText: 'issue code with a column and the cell as sent, for the seller only',
  },
  SellerRowSummary: { noCustomerText: 'the seller report line of a row' },
  SellerProductPatch: {
    noCustomerText:
      'draft content for the own-import row-save use case, which claim-checks every text itself',
  },
  SellerVariantPlan: {
    noCustomerText: 'option codes and V4 fields of a variant row, no free text',
  },
  SellerGroupPlan: {
    noCustomerText:
      'plan of one group for the own-import row use cases, which claim-check every text themselves',
  },
  CheckedSellerRow: { noCustomerText: 'the seller check result of a row' },
  CheckedSellerGroup: { noCustomerText: 'the seller check result of a group of rows' },
  SellerGroupRows: {
    noCustomerText: 'raw cells of a seller import file; never shown to customers',
  },
  SellerImportJob: { noCustomerText: 'seller job record: counts, states and a cleaned file label' },
  SellerRowRecord: {
    noCustomerText: 'seller report row: codes and the title as the seller sent it',
  },
  AttributeDefinition: { noCustomerText: 'aggregate class around AttributeDefinitionState' },
  AttributeFamily: { noCustomerText: 'aggregate class around AttributeFamilyState' },
  CategoryAttributeLink: { noCustomerText: 'aggregate class around CategoryAttributeLinkState' },
  AttributeRelaxationRequest: {
    noCustomerText: 'aggregate class around AttributeRelaxationRequestState',
  },
  AttributeValueSuggestion: {
    noCustomerText: 'aggregate class around AttributeValueSuggestionState',
  },
  AttributeValueSuggestionState: {
    noCustomerText:
      "a seller's value suggestion: ids, status codes, times and the seller's own text, shown to admins only; an approval writes the value's labels through the attribute editor, which claim-checks them",
  },
  BrandProposalMailFacts: {
    noCustomerText:
      'facts of the one mail to a seller about their brand proposal; never shown to buyers',
  },
  BrandProposalMail: {
    noCustomerText: 'the plain-text mail to a seller; never shown to buyers',
  },
  SuggestionNoticeFacts: {
    noCustomerText: 'facts of the one mail to a seller about a suggestion; never shown to buyers',
  },
  SuggestionNoticeMail: {
    noCustomerText: 'the plain-text mail to a seller; never shown to buyers',
  },
  VariantRequest: { noCustomerText: 'aggregate class around VariantRequestState' },
  VariantRequestState: {
    noCustomerText:
      "a seller's size request: ids, option codes, status codes, times and the reviewer's decline reason, shown to the requesting seller and admins only; no buyer text, and an approval writes the variant through the product draft save",
  },
  VariantRequestNoticeFacts: {
    noCustomerText: 'facts of the one mail to a seller about a size request; never shown to buyers',
  },
  VariantRequestNoticeMail: {
    noCustomerText: 'the plain-text mail to a seller; never shown to buyers',
  },
  TopicSuggestion: {
    noCustomerText: 'aggregate class around TopicSuggestionState',
  },
  TopicSuggestionState: {
    noCustomerText:
      "a seller's tag suggestion: ids, status codes, times and the seller's own text, shown to admins only; the text is claim-checked when it is suggested and again when an approval makes it a topic name",
  },
  TopicSuggestionNoticeFacts: {
    noCustomerText:
      'facts of the one mail to a seller about a tag suggestion; never shown to buyers',
  },
  TopicSuggestionNoticeMail: {
    noCustomerText: 'the plain-text mail to a seller; never shown to buyers',
  },
  AttributeRelaxationRequestState: {
    noCustomerText: 'a two-admin request: ids, kind and status codes, times; no text',
  },
  LocalizedText: { noCustomerText: 'carrier type; every use sits inside a classified type' },
  OfferMovedPayloadRefused: { noCustomerText: 'refusal code with fixed paths' },
  PlatformCategory: { noCustomerText: 'aggregate class around PlatformCategoryState' },
  CategoryText: { table: 'CATEGORY_TEXT_FIELDS' },
  CategorySeo: { table: 'CATEGORY_SEO_FIELDS' },
  ShelfText: { table: 'SHELF_TEXT_FIELDS' },
  CategoryProposalView: {
    noCustomerText:
      "a seller's proposal read model; its texts are ShelfText, checked when proposed",
  },
  ShelfView: { noCustomerText: 'a shelf read model; its texts are ShelfText' },
  EditableCategory: {
    noCustomerText:
      'editor read model; its texts and search-result fields are CategoryText and CategorySeo',
  },
  FieldIssue: { noCustomerText: 'field path and a problem code' },
  // The category tree import (C7a): file cells are read, claim-checked (and content-filtered)
  // in every locale before any plan is made, then written through the editor's own functions.
  ImportRowTexts: {
    noCustomerText:
      'cells of an import file row; every cell is claim-checked before the plan and written as CategoryText',
  },
  ParsedImportRow: {
    noCustomerText:
      'one import file row; its cells are claim-checked before the plan (category import)',
  },
  ParsedImport: { noCustomerText: 'the rows of an import file; see ParsedImportRow' },
  ColumnsRefusal: { noCustomerText: 'column positions and problem codes of an import header' },
  ImportRowResult: {
    noCustomerText: 'row number, slug, action and problem codes of a dry run; no text cell',
  },
  RestructureChange: {
    noCustomerText: 'ids, a position, a status and a change kind of a move, merge or archive',
  },
  RestructurePlan: { noCustomerText: 'category ids and levels of a move, merge or archive plan' },
  TreeEdge: { noCustomerText: 'a category id and its parent id' },
  HiddenChange: { noCustomerText: 'ids and a state code' },
  SubtreeEdge: { noCustomerText: 'a category id, its parent id and its merge target id' },
  PlaceMove: { noCustomerText: 'a category and the position it moves to' },
  PlacePlan: { noCustomerText: 'category ids and positions' },
  PublishedOfferIdsInput: { noCustomerText: 'ids and a page size' },
  Product: { noCustomerText: 'aggregate class around ProductState' },
  Brand: { noCustomerText: 'aggregate class around BrandState' },
  // A brand's name and summary are read on its public page, but only an admin makes a brand public
  // (a seller's proposal is a draft until approved), and no certification claim is put in a
  // brand: the claim-text control covers product revisions, offers and category names only.
  BrandState: {
    noCustomerText: 'admin-approved brand text, outside the claim-text control (brand package)',
  },
  BrandContent: { noCustomerText: 'the editable text of a brand; see BrandState' },
  BrandSeo: { noCustomerText: 'the search texts of a brand; see BrandState' },
  BrandFocus: { noCustomerText: 'two percentages of the header picture' },
  BrandTextInput: { noCustomerText: 'one translation of the brand summary; see BrandState' },
  BrandSpellings: {
    noCustomerText: 'an active brand as a proposal is compared with; see BrandState',
  },
  BrandSimilarityIndex: {
    noCustomerText: 'the comparison over BrandSpellings; holds no text of its own',
  },
  SimilarBrand: {
    noCustomerText: 'a hint for the admin who decides on a proposal; see BrandState',
  },
  BrandFieldProblem: { noCustomerText: 'field path and a problem code' },
  ActivityFieldProblem: { noCustomerText: 'field path and a problem code' },
  CultureFieldProblem: { noCustomerText: 'field path and a problem code' },
  CultureLocales: { noCustomerText: 'locale codes' },
  CultureCategoryRow: { noCustomerText: 'ids, a visibility flag and a mark code' },
  EffectiveCategoryMarks: { noCustomerText: 'flags, mark codes and category ids' },
  MarkedCategoryNode: { noCustomerText: 'category ids' },
  // The visibility rule of multi-culture package 3a: codes, ids, flags and type codes only. A
  // culture's code is claim-checked when it is created (see CultureState).
  VisibilityCulture: { noCustomerText: 'a culture id, code, status, order and a type code' },
  OfferCultureFacts: { noCustomerText: 'culture ids, type codes and category marks' },
  CultureVisibility: { noCustomerText: 'a flag and a reason code' },
  CultureVisibilityUnavailable: { noCustomerText: 'an error code' },
  CultureName: {
    noCustomerText:
      'the name and short description of a culture in one locale; checked by the claim-term matcher on every admin write (a changed text is refused when it asserts a certification); see CultureState',
  },
  CultureContent: { noCustomerText: 'the names of a culture; see CultureName' },
  CultureChange: { noCustomerText: 'the fields an admin edit may change; see CultureState' },
  CultureState: {
    noCustomerText: 'a culture as stored; its text is claim-checked on write, see CultureName',
  },
  ActivityLocales: { noCustomerText: 'locale codes' },
  BusinessActivityContent: {
    noCustomerText:
      'panel-only names and description of a business activity (admin and seller panels); refused when they assert a certification; see BusinessActivityState',
  },
  TopicContent: { table: 'TOPIC_CONTENT_FIELDS' },
  TopicFieldProblem: { noCustomerText: 'field path and a problem code' },
  TopicLocales: { noCustomerText: 'locale codes' },
  TopicState: { table: 'TOPIC_FIELDS' },
  TopicTerm: { table: 'TOPIC_TERM_FIELDS' },
  ReviewChecklistItem: {
    noCustomerText:
      'an id and the text of a reviewer check of a business activity (admin panel only); refused when it asserts a certification, as the activity names',
  },
  BusinessActivityState: {
    noCustomerText: 'a business activity as stored; panel-only text, see BusinessActivityContent',
  },
  // The history of a business activity (business activities v2, phase 2): admin-panel only.
  ActivityRevisionMeta: { noCustomerText: 'ids, an action code, an admin reason and an instant' },
  ActivityDefinition: {
    noCustomerText:
      'a snapshot of a business activity (code, status, names, description, category ids), copied from BusinessActivityState after its claim check; admin panel only',
  },
  ActivityRevisionRecord: {
    noCustomerText: 'a stored revision of a business activity; see ActivityDefinition',
  },
  // Activity names for the sellers' change-request queue (business activities v2, phase 3).
  BusinessActivityLabel: {
    noCustomerText:
      'the code, default-locale name and status of a business activity, read from BusinessActivityState; admin panel only',
  },
  BusinessActivityReviewChecklist: {
    noCustomerText:
      'the label and the review checklist items of a business activity, read from BusinessActivityState (claim-checked when saved); admin panel only',
  },
  RateVerdict: { noCustomerText: 'numbers' },
  SavedFilter: {
    noCustomerText:
      "an admin's own saved view; its name is shown to admins only and never to a customer",
  },
  VariantValidationResult: { noCustomerText: 'issue codes with fixed paths' },
  AttributeBounds: { noCustomerText: 'numbers' },
  AttributeMergeOption: { noCustomerText: 'two option codes of a merge; no text' },
  VariantTypeSettingsContent: {
    noCustomerText:
      'display codes, swatch colours and one seller-panel help sentence per locale; the help is shown to sellers only and the settings edit claim-checks it, fail closed',
  },
  VariantTypeSettingsState: {
    noCustomerText: 'the stored settings revision; see VariantTypeSettingsContent',
  },
  VariantTypeSettings: { noCustomerText: 'aggregate class around VariantTypeSettingsState' },
  OrderableOption: {
    noCustomerText: 'an option code, its position and the labels it is sorted by; no new text',
  },
  AttributeDefinitionState: { table: 'ATTRIBUTE_DEFINITION_FIELDS' },
  AttributeDisplaySettings: { table: 'ATTRIBUTE_DISPLAY_FIELDS' },
  AttributeFamilyState: { table: 'FEATURE_SET_FIELDS' },
  AttributeOption: { table: 'ATTRIBUTE_OPTION_FIELDS' },
  // Core group phase 3: a country list value is an attribute option once written; its labels are
  // checked through the seed text check before the conversion writes them.
  CountryListOption: { table: 'ATTRIBUTE_OPTION_FIELDS' },
  ValueSuggestion: {
    noCustomerText:
      "an attribute code, a list value code and the seller's own stored text, read back to its form",
  },
  SuggestionField: { noCustomerText: "a form field's code, type and option codes" },
  DescriptionOffer: {
    noCustomerText:
      "a locale, a kind and the product's own stored description detail, read back to its form",
  },
  CatalogBatchTooLarge: { noCustomerText: 'refusal code' },
  CatalogUnavailable: { noCustomerText: 'refusal code' },
  CategoryAttributeLinkState: { noCustomerText: 'ids, attribute codes and counts; no text' },
  EffectiveAttributes: { noCustomerText: 'ids and attribute codes of a resolution; no text' },
  EffectiveFilter: { noCustomerText: 'an attribute code and a category id; no text' },
  LinkFact: { noCustomerText: 'a feature set id and attribute codes; no text' },
  CatalogFacade: { noCustomerText: 'interface of methods' },
  CatalogIndexFacade: { noCustomerText: 'interface of methods' },
  CatalogValidationFailed: { noCustomerText: 'refusal code with fixed paths' },
  CertificateExpiryNoticeMail: {
    noCustomerText: 'mail to an Offer owner from a type code, a count and a date; never content',
  },
  Classification: { noCustomerText: 'sensitive-change verdict: codes and flags' },
  MissingDetailsEmail: {
    noCustomerText: 'mail to a seller from fixed English text, product names and detail names',
  },
  MissingDetailsEmailInput: {
    noCustomerText: 'input of the seller mail: names already in the catalogue, never typed text',
  },
  MissingDetailsEmailProduct: {
    noCustomerText: 'a product name and detail names already in the catalogue',
  },
  CategoryName: { table: 'CATEGORY_NAME_FIELDS' },
  DraftText: { noCustomerText: 'a text found in a draft, already named by its checked field id' },
  FamilyAttribute: { table: 'FAMILY_ATTRIBUTE_FIELDS' },
  FamilyGroup: { table: 'FAMILY_GROUP_FIELDS' },
  FeatureSetContent: {
    noCustomerText: 'the names and groups of a feature set; see AttributeFamilyState',
  },
  FreezeInput: { noCustomerText: 'working input of the freeze; its texts are checked as content' },
  FreezeIssue: { noCustomerText: 'issue code with a fixed path' },
  OutcomeInput: { noCustomerText: 'ids and a decision code' },
  Offer: { noCustomerText: 'aggregate class around OfferState' },
  OfferState: { table: 'OFFER_FIELDS' },
  OfferPendingHistory: { noCustomerText: 'history kind, field ids and an instant' },
  OfferTagState: { noCustomerText: 'tag status, codes, ids, times and the TagBadge copy' },
  OfferTagPendingHistory: { noCustomerText: 'tag history: statuses, codes, ids and an instant' },
  TagSettlement: { noCustomerText: 'counts' },
  TagClaimQuery: { noCustomerText: 'claim query: ids, codes and a flag, built from stored state' },
  TagDecision: { noCustomerText: 'certification decision: codes, ids, instants and a TagBadge' },
  TagBadge: {
    noCustomerText:
      "display copy of certification's badge data (issuer display name included), written only by certification and never entered here (ADR-0028 d3)",
  },
  TagCopy: { noCustomerText: 'claim copy: basis, certificate ids and an instant' },
  TagActor: { noCustomerText: 'actor kind and account id' },
  ClaimFacts: { noCustomerText: 'ids of the revision, its variants and category paths' },
  OfferSearchFacts: {
    noCustomerText: 'read model feed: ids, a flag and OfferSearchText, nothing entered here',
  },
  OfferSearchVariant: {
    noCustomerText:
      'read copy of a published Variant: ids, a position, a GTIN, facet codes and its label (claim-checked when the revision was frozen); the label is index words only, never shown from the index',
  },
  OfferSearchAttributes: {
    noCustomerText:
      'index words and facet codes read from a published revision: brand name and aliases (an approved brand entity), a country name from the ISO list, option labels and searchable text values (admin text claim-checked when written; seller text claim-checked when the revision was frozen); matching only, never shown and never a certification claim',
  },
  SearchOption: {
    noCustomerText:
      'read copy of a published definition option label (admin text, claim-checked when written) and a merge target code',
  },
  SearchDefinition: {
    noCustomerText:
      'read copy of a published definition: type, flags and options (admin text, claim-checked when written)',
  },
  LoadedSearchDefinition: {
    noCustomerText:
      'read copy of a published definition with its names and options (admin text, claim-checked when written)',
  },
  SearchBrand: {
    noCustomerText: 'an approved brand entity: address, name and aliases (not product content)',
  },
  SearchAttributeFacts: {
    noCustomerText:
      'the same words and facet codes as OfferSearchAttributes, before they leave catalog',
  },
  SearchFilterOption: {
    noCustomerText:
      'an option code with its label: admin text claim-checked when written, a brand name or an ISO country name',
  },
  SearchFilterDefinition: {
    noCustomerText:
      'a filter of a listing: attribute code, name and options (admin text, claim-checked when written)',
  },
  SearchFiltersRequest: {
    noCustomerText: 'a category id, a locale tag, brand addresses and country codes',
  },
  SearchFilterUnavailable: { noCustomerText: 'one error code' },
  FoodVocabularyUnavailable: { noCustomerText: 'one error code' },
  CatalogFiltersFacade: { noCustomerText: 'a facade interface: no text of its own' },
  OfferReviewQueueSnapshot: {
    noCustomerText: 'a count and a timestamp of the review queue: no text',
  },
  OfferReviewQueueFailure: { noCustomerText: 'a failure code of the queue read: no text' },
  CatalogSellerOffersFacade: { noCustomerText: 'a facade interface of counts per seller: no text' },
  CatalogWorkQueueFacade: { noCustomerText: 'a facade interface of dashboard counts: no text' },
  CatalogPrivacyFacade: {
    noCustomerText: 'a facade interface of account erasure: an account id in, a count out',
  },
  OfferSearchText: {
    noCustomerText:
      'read copy of the published revision text, already claim-checked when the revision was frozen',
  },
  OfferSellUnits: { noCustomerText: 'sell units, numbers and ids' },
  OfferListing: {
    noCustomerText:
      'read copy of the published revision name and Variant label, already claim-checked when the revision was frozen, with ids and tags',
  },
  PublishedProduct: {
    noCustomerText:
      'read copy of the published revision texts and Variant labels, already claim-checked when the revision was frozen, with ids and the name of the active brand (an approved brand entity, not product content)',
  },
  PublishedSpecification: {
    noCustomerText:
      'read copy of a published revision attribute value (seller text already claim-checked when the revision was frozen) and the attribute name or option label (admin text, claim-checked when written)',
  },
  SpecificationOption: {
    noCustomerText:
      'read copy of a published definition option label (admin text, claim-checked when written) and a merge target code',
  },
  SpecificationDefinition: {
    noCustomerText:
      'read copy of a published definition: type, flags, names and options (admin text, claim-checked when written)',
  },
  SpecificationLocales: { noCustomerText: 'two locale tags' },
  PublishedSpecificationGroup: {
    noCustomerText: 'a family group code and its PublishedSpecification rows',
  },
  BrandProductIds: { noCustomerText: 'product ids and one flag; no text' },
  ShowcaseBrandCard: {
    noCustomerText:
      'read copy of an active brand for a showcase tile: id, slug, the brand name and the logo alt text; admin-approved brand text, outside the claim-text control, like BrandState',
  },
  ShowcaseCategory: {
    noCustomerText:
      'public tree view for a showcase tile: ids, slug and one published category name, already claim-checked when written, with numbers, a flag and the image URL',
  },
  BrandPictureView: {
    noCustomerText: 'a picture id, its pixel size and code-built paths; no text',
  },
  PublishedProductVariant: {
    noCustomerText: 'published Variant label read back from a revision, with ids and a position',
  },
  PublishedVariantType: {
    noCustomerText:
      'read copy of a published attribute name and its option labels (admin text, claim-checked when written), with a display style and colours',
  },
  PublishedImageRef: { noCustomerText: 'a photo id and its pixel size; no text' },
  ProductLinkFacts: { noCustomerText: 'two flags (on sale, sold by the asked seller); no text' },
  PublishedProductCard: {
    noCustomerText:
      'published product name, read back from a revision, with a category id and a photo id',
  },
  OfferListingTag: { noCustomerText: 'tag status, basis code and the OfferListingBadge copy' },
  OfferBadge: {
    noCustomerText:
      "allow-listed copy of certification's live badge and its type name; never entered here (offerBadges)",
  },
  OfferListingBadge: {
    noCustomerText:
      "display copy of certification's badge data, written only by certification and never entered here (ADR-0028 d3)",
  },
  PlatformCategoryState: { table: 'PLATFORM_CATEGORY_FIELDS' },
  StoredCategoryNode: {
    noCustomerText:
      'read copy of stored category rows: ids, status, slug and the published CategoryName rows, already claim-checked when written',
  },
  PickerNode: {
    noCustomerText:
      'read copy of stored category rows for the picker: ids, status, position and the published CategoryName rows, already claim-checked when written',
  },
  PickerChoice: {
    noCustomerText:
      'one picker choice: id, level, a published category name and the path of published names, already claim-checked when written',
  },
  ProductCategoryNode: {
    noCustomerText: 'ids and status of a category, for the product category rules; no text',
  },
  CategoryMoveNoticeMail: {
    noCustomerText:
      'the plain-text mail to a seller about a moved product: product code and category names; never shown to buyers',
  },
  ProductCategoryIssue: {
    noCustomerText: 'a path and a closed code of a refused product category; no text',
  },
  ProductCategoryOptions: {
    noCustomerText: 'switches of the product category check (same-branch); no text',
  },
  LiveCategory: {
    noCustomerText:
      'public tree view: ids, slug and one published category name, already claim-checked when written, with numbers',
  },
  CategoryTreeUnavailableError: { noCustomerText: 'error with a fixed reason' },
  PublicCategoryDetails: {
    noCustomerText:
      'read copy of stored category fields: the menu switch, the picture id, the English SEO fields and the published short descriptions, already claim-checked when written (C3a)',
  },
  PublicCategory: {
    noCustomerText:
      'public tree view: LiveCategory with the published short description and SEO fields, already claim-checked when written, with flags and numbers',
  },
  AdminStoredCategory: {
    noCustomerText:
      'admin read copy of stored category rows in any status: ids, slug and the published CategoryName rows, already claim-checked when written',
  },
  AdminCategoryRow: {
    noCustomerText:
      'admin tree row: ids, slug, status, the published CategoryName rows (already claim-checked when written) and numbers',
  },
  CategoryProductFact: { noCustomerText: 'category ids and counts of Offers; no text' },
  CategoryCounts: { noCustomerText: 'counts only' },
  CategoryImpactCounts: { noCustomerText: 'counts only' },
  AssistantCategory: {
    noCustomerText:
      'the public tree view for the buyer assistant: ids, slug, depth and one published category name, already claim-checked when written',
  },
  IndexCategory: {
    noCustomerText:
      'the public tree view for search: ids, slug, depth and one published category name, already claim-checked when written',
  },
  CatalogActivitiesFacade: { noCustomerText: 'interface of methods' },
  CatalogCulturesFacade: { noCustomerText: 'interface of methods' },
  CatalogCultureSummary: {
    noCustomerText:
      'id, code, status and required type of a culture, and its names already claim-checked when written; read in process by sellers only',
  },
  CatalogAssistantFacade: { noCustomerText: 'interface of methods' },
  CatalogSellerAssistantFacade: { noCustomerText: 'interface of methods' },
  SellerAssistantOfferRow: {
    noCustomerText:
      "ids, codes and the seller's own SKU, with a read copy of the product name already claim-checked when written; read in process by the seller assistant for that seller only",
  },
  SellerAssistantOffer: {
    noCustomerText: 'a SellerAssistantOfferRow with status and reason codes only',
  },
  SellerAssistantOffers: { noCustomerText: 'SellerAssistantOfferRow rows and counts' },
  SellerAssistantOfferSelection: { noCustomerText: 'own offer ids and a count' },
  SellerAssistantTodayOffers: { noCustomerText: 'own offer counts for the Today card' },
  SellerAssistantTable: {
    noCustomerText: 'the cells of the seller own price list file, read and never published',
  },
  SellerAssistantProduct: {
    noCustomerText: 'a published PLATFORM product name, brand and category as the search shows it',
  },
  SellerAssistantTableFailure: { noCustomerText: 'a file refusal code' },
  SellerAssistantMatchFailure: { noCustomerText: 'a refusal code' },
  SellerAssistantBarcodeMatch: { noCustomerText: 'a barcode and a SellerAssistantProduct' },
  SellerAssistantNameMatch: { noCustomerText: 'a name and up to 3 SellerAssistantProduct rows' },
  SellerAssistantSkuMatch: { noCustomerText: 'the seller own SKU, an offer id and a product name' },
  ProductLinksInvalid: {
    noCustomerText: 'a refusal code and field paths of a picked-products list',
  },
  ProductState: { noCustomerText: 'ids, codes, status and times; the texts are revision content' },
  ProductTypeHandler: { noCustomerText: 'interface of methods' },
  RateReservation: { noCustomerText: 'numbers and times' },
  RateLimit: { noCustomerText: 'numbers' },
  RevisionSummary: {
    noCustomerText: 'a comparison view of RevisionContent; its names are checked content',
  },
  RevisionContent: { table: 'REVISION_CONTENT_FIELDS' },
  RevisionText: { table: 'REVISION_TEXT_FIELDS' },
  RevisionVariantContent: { table: 'REVISION_VARIANT_FIELDS' },
  SellUnit: { noCustomerText: 'numbers and ids' },
  SellUnitKey: { noCustomerText: 'ids' },
  SellUnitLabel: {
    noCustomerText: 'published product name and Variant label, read back from a revision',
  },
  SensitiveChangesPolicy: { noCustomerText: 'flags per change kind' },
  StoredRevision: { noCustomerText: 'record around the content; the texts are RevisionContent' },
  LabelDifference: {
    noCustomerText: 'admin report row: a stored label and the built one, never sent to a buyer',
  },
  VariantAxisValue: {
    noCustomerText: 'option label of the attribute definition, checked there (option-label)',
  },
  VariantDraft: { noCustomerText: 'ids and option codes; labels are RevisionVariantContent' },
  VariantIssue: { noCustomerText: 'issue code with a fixed path' },
  AxisIssue: { noCustomerText: 'issue code with a fixed path' },
  VariantRecord: { noCustomerText: 'ids and times' },
  VariantShipping: { noCustomerText: 'four whole numbers (grams, millimetres); no text' },
  WorkingCopy: { noCustomerText: 'opaque draft; its texts are checked before any write (6.1)' },
};
