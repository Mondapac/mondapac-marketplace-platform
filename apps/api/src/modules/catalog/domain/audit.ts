import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import type { ProductScope } from './product';
import { TAX_RULE_CHOICES } from './category-tax-rule';
import { OFFER_REVIEW_REASONS } from './offer-review-policy';
import { OFFER_HANDLING_AUDIT_CODES } from './offer-handling';
import { IMAGE_TAKEDOWN_REASONS, OFFER_CHANGE_REASONS, PRODUCT_CHANGE_REASONS } from './events';
import { DIET_REVIEW_REJECT_REASONS } from './diet-review';
import {
  MAX_PROPOSED_TAG_TYPES,
  OFFER_CHANGE_FIELDS,
  OFFER_CHANGE_SUPERSEDED_CAUSES,
} from './offer-pending-change';

// The audited actions of catalog (catalog design 11.3), registered at boot with
// `registerAuditActions('catalog', CATALOG_AUDIT_ACTIONS)`. Ids, codes, counts and booleans only:
// no name, no text, no reason text. The actor is the admin of the context.

/** The audit target type of a product. */
export const CATALOG_PRODUCT_TARGET = 'catalog.product';

const scope = auditField.enumOf(['platform', 'seller'] as const);

/** The audit code of a product scope (audit enums are lower-case codes). */
export const scopeCode = (value: ProductScope): 'platform' | 'seller' =>
  value === 'PLATFORM' ? 'platform' : 'seller';

/** An admin paused a published product (design 4.1a); its Offers went off sale with it. */
export const ProductPausedAudit = defineAuditAction({
  action: 'catalog.product.paused',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  before: { paused: auditField.boolean() },
  after: { paused: auditField.boolean(), scope, offerCount: auditField.integer() },
});

/** An admin resumed a paused product (design 4.1a); its Offers were asked again and listed. */
export const ProductResumedAudit = defineAuditAction({
  action: 'catalog.product.resumed',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  before: { paused: auditField.boolean() },
  after: { paused: auditField.boolean(), scope, offerCount: auditField.integer() },
});

/**
 * An admin deleted an unused photo from the library of a PLATFORM product (P1 admin product
 * images). The ids only: the picture itself is never in the audit log.
 */
export const ProductImageDeletedAudit = defineAuditAction({
  action: 'catalog.product.image-deleted',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  before: { imageId: auditField.id() },
  after: { imageId: auditField.optional(auditField.id()) },
});

/**
 * An admin chose which version of a photo of a PLATFORM product the shop shows: the studio version
 * or the Original (photo studio 1d). The ids and the choice only.
 */
export const ProductImageStudioChoiceAudit = defineAuditAction({
  action: 'catalog.product.image-studio-choice-changed',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  before: { imageId: auditField.id(), choice: auditField.enumOf(['studio', 'original'] as const) },
  after: { imageId: auditField.id(), choice: auditField.enumOf(['studio', 'original'] as const) },
});

/**
 * An admin re-processed one photo of a product from the product version review (photo studio 3c):
 * a studio job at the Market's current settings version was queued. The ids and the version only.
 */
export const ProductImageStudioReprocessAudit = defineAuditAction({
  action: 'catalog.product.image-studio-reprocess-requested',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  before: { imageId: auditField.id() },
  after: { imageId: auditField.id(), settingsVersion: auditField.integer() },
});

/**
 * An admin forced the Original of one photo of a product and locked it, or lifted the lock, from
 * the product version review (photo studio 3c). The ids, the choice and the lock only.
 */
export const ProductImageOriginalForcedAudit = defineAuditAction({
  action: 'catalog.product.image-original-forced-changed',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  before: {
    imageId: auditField.id(),
    choice: auditField.enumOf(['studio', 'original'] as const),
    forced: auditField.boolean(),
  },
  after: {
    imageId: auditField.id(),
    choice: auditField.enumOf(['studio', 'original'] as const),
    forced: auditField.boolean(),
  },
});

/**
 * An admin marked the quality warnings of one photo of a product «Looks fine», or took the mark
 * back, from the product version review (photo studio 3d-2). The ids and the mark only.
 */
export const ProductImageLooksFineAudit = defineAuditAction({
  action: 'catalog.product.image-looks-fine-changed',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  before: { imageId: auditField.id(), looksFine: auditField.boolean() },
  after: { imageId: auditField.id(), looksFine: auditField.boolean() },
});

/** A SELLER product was withdrawn by an admin (design 4.1); its Offer was deleted. */
export const ProductWithdrawnAudit = defineAuditAction({
  action: 'catalog.product.withdrawn',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['unpublished', 'published'] as const) },
  after: {
    status: auditField.enumOf(['withdrawn'] as const),
    scope,
    offerCount: auditField.integer(),
  },
});

/** A PLATFORM product was retired (design 4.1; CAT-48) with the Offer count the admin confirmed. */
export const ProductRetiredAudit = defineAuditAction({
  action: 'catalog.product.retired',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['published'] as const), paused: auditField.boolean() },
  after: {
    status: auditField.enumOf(['retired'] as const),
    scope,
    offerCount: auditField.integer(),
    confirmedOfferCount: auditField.integer(),
  },
});

/**
 * A Simple product became Configurable by Add sizes (design 4.2a; variants V9): ids, codes and
 * counts only. `offerCount` is the Offers on the product when it changed, `offOfferCount` those of
 * sellers who may not sell the new type, which went off sale with the cause `type-not-allowed`.
 */
export const ProductTypeChangedAudit = defineAuditAction({
  action: 'catalog.product.type-changed',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  before: { typeCode: auditField.enumOf(['simple'] as const) },
  after: {
    typeCode: auditField.enumOf(['configurable'] as const),
    scope,
    offerCount: auditField.integer(),
    offOfferCount: auditField.integer(),
    axisCount: auditField.integer(),
  },
});

/** The audit target type of a platform import job. */
export const CATALOG_PLATFORM_IMPORT_TARGET = 'catalog.platform-import';

/**
 * An admin confirmed a platform import (design 14a): the file was checked, the choice made and the
 * run queued. Counts and the choice only; the file's SHA-256 is on the job row (`file_sha256`), which
 * the audit target id points to, because the audit vocabulary has no text field.
 */
export const PlatformImportStartedAudit = defineAuditAction({
  action: 'catalog.platform-import.started',
  targetType: CATALOG_PLATFORM_IMPORT_TARGET,
  actors: ['authenticated'],
  before: { state: auditField.enumOf(['checked'] as const) },
  after: {
    state: auditField.enumOf(['queued'] as const),
    startAs: auditField.enumOf(['inactive', 'active'] as const),
    skipErrors: auditField.boolean(),
    rows: auditField.integer(),
    toImport: auditField.integer(),
    errorRows: auditField.integer(),
  },
});

/** The audit target type of a seller import job. */
export const CATALOG_SELLER_IMPORT_TARGET = 'catalog.seller-import';

/**
 * A seller's member confirmed an import (design 14c): the file was checked, the choice made and the
 * run queued. Counts and the mode only; the file's SHA-256 is on the job row (`file_sha256`), which
 * the audit target id points to, because the audit vocabulary has no text field.
 */
export const OwnImportStartedAudit = defineAuditAction({
  action: 'catalog.own-import.started',
  targetType: CATALOG_SELLER_IMPORT_TARGET,
  actors: ['authenticated'],
  before: { state: auditField.enumOf(['checked'] as const) },
  after: {
    state: auditField.enumOf(['queued'] as const),
    mode: auditField.enumOf(['my-products', 'sell-from-catalogue'] as const),
    skipErrors: auditField.boolean(),
    rows: auditField.integer(),
    toImport: auditField.integer(),
    errorRows: auditField.integer(),
  },
});

/** The audit target type of a saved filter. */
export const CATALOG_SAVED_FILTER_TARGET = 'catalog.saved-filter';

const savedFilterVisibility = auditField.enumOf(['me', 'everyone'] as const);

/** The lists a saved filter can belong to (the keys of `SAVED_FILTER_LISTS`). */
export const SAVED_FILTER_AUDIT_LISTS = [
  'admin.catalog.products',
  'seller.catalog.products',
  'seller.catalog.offers',
] as const;
export type SavedFilterAuditList = (typeof SAVED_FILTER_AUDIT_LISTS)[number];
const savedFilterList = auditField.enumOf(SAVED_FILTER_AUDIT_LISTS);

/**
 * An admin or a seller member saved a filter for everyone (design 9.2d, 9.2e). The name is not
 * audited: ids and codes only.
 */
export const SavedFilterSharedAudit = defineAuditAction({
  action: 'catalog.saved-filter.shared',
  targetType: CATALOG_SAVED_FILTER_TARGET,
  actors: ['authenticated'],
  after: { listKey: savedFilterList, visibility: savedFilterVisibility },
});

/**
 * An admin changed a filter that is, or was, shared with everyone: renamed it or moved it between
 * "me" and "everyone". `ownedByActor` is false when an admin with the share key changed somebody
 * else's filter.
 */
export const SavedFilterChangedAudit = defineAuditAction({
  action: 'catalog.saved-filter.changed',
  targetType: CATALOG_SAVED_FILTER_TARGET,
  actors: ['authenticated'],
  before: { visibility: savedFilterVisibility },
  after: {
    listKey: savedFilterList,
    visibility: savedFilterVisibility,
    renamed: auditField.boolean(),
    ownedByActor: auditField.boolean(),
  },
});

/** An admin deleted a filter that was shared with everyone. */
export const SavedFilterRemovedAudit = defineAuditAction({
  action: 'catalog.saved-filter.removed',
  targetType: CATALOG_SAVED_FILTER_TARGET,
  actors: ['authenticated'],
  before: { listKey: savedFilterList, visibility: savedFilterVisibility },
  after: { ownedByActor: auditField.boolean() },
});

/** The audit target type of an attribute definition (attributes plan, package A2). */
export const CATALOG_ATTRIBUTE_DEFINITION_TARGET = 'catalog.attribute-definition';

const definitionStatus = auditField.enumOf(['draft', 'active', 'archived'] as const);

/** What the audit keeps of a definition's revision: flags and counts, never a name or a label. */
const definitionShape = {
  status: definitionStatus,
  revisionNo: auditField.integer(),
  material: auditField.boolean(),
  isVariantOption: auditField.boolean(),
  optionCount: auditField.integer(),
  activeOptionCount: auditField.integer(),
};

/** An admin created a definition as a draft (A2). */
export const AttributeDefinitionCreatedAudit = defineAuditAction({
  action: 'catalog.attribute-definition.created',
  targetType: CATALOG_ATTRIBUTE_DEFINITION_TARGET,
  actors: ['authenticated'],
  after: definitionShape,
});

/**
 * An admin saved a new revision of a definition (A2; catalog design 8.2). The flags before and
 * after show a change of `material` or of the variant flag. Clearing `material` on a published
 * definition is not an edit: it is the confirm of a two-person request, and then the row names the
 * request and its requester; the actor is the confirming admin, so both account ids are here.
 */
export const AttributeDefinitionRevisedAudit = defineAuditAction({
  action: 'catalog.attribute-definition.revised',
  targetType: CATALOG_ATTRIBUTE_DEFINITION_TARGET,
  actors: ['authenticated'],
  before: definitionShape,
  after: {
    ...definitionShape,
    relaxationRequestId: auditField.optional(auditField.id()),
    requestedByAccountId: auditField.optional(auditField.id()),
  },
});

/**
 * A reviewer rejected, or its author withdrew, an attribute edit in Admin Inbox › System requests,
 * and the content before came back as a new revision. `requestId` names the System request, so a
 * revert is never mistaken for an admin's own edit.
 */
export const AttributeDefinitionRevertedAudit = defineAuditAction({
  action: 'catalog.attribute-definition.reverted',
  targetType: CATALOG_ATTRIBUTE_DEFINITION_TARGET,
  actors: ['authenticated'],
  before: definitionShape,
  after: { ...definitionShape, requestId: auditField.id() },
});

/**
 * The release gave an attribute or its values their names in the Market's starting languages
 * (`AddStartingNames`), as the system. `texts` counts the names and labels; no text is recorded.
 */
export const AttributeStartingNamesAddedAudit = defineAuditAction({
  action: 'catalog.attribute-definition.starting-names-added',
  targetType: CATALOG_ATTRIBUTE_DEFINITION_TARGET,
  actors: ['system'],
  after: { revisionNo: auditField.integer(), texts: auditField.integer() },
});

/** An admin published a draft definition: sellers now see it where a feature set names it. */
export const AttributeDefinitionPublishedAudit = defineAuditAction({
  action: 'catalog.attribute-definition.published',
  targetType: CATALOG_ATTRIBUTE_DEFINITION_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['draft'] as const) },
  after: definitionShape,
});

/** An admin set aside a draft that was never published; it is archived, never deleted. */
export const AttributeDefinitionDiscardedAudit = defineAuditAction({
  action: 'catalog.attribute-definition.discarded',
  targetType: CATALOG_ATTRIBUTE_DEFINITION_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['draft'] as const) },
  after: {
    status: auditField.enumOf(['archived'] as const),
    requestId: auditField.optional(auditField.id()),
  },
});

/**
 * An admin merged one value of a select attribute into another (A8; plan ت۶). Counts only: no
 * label and no value code (the audit vocabulary has no free-text field). `mergedValueCount` is how
 * many values of the new revision point at another value.
 */
export const AttributeValuesMergedAudit = defineAuditAction({
  action: 'catalog.attribute-definition.values-merged',
  targetType: CATALOG_ATTRIBUTE_DEFINITION_TARGET,
  actors: ['authenticated'],
  before: definitionShape,
  after: {
    ...definitionShape,
    mergedValueCount: auditField.integer(),
    requestId: auditField.optional(auditField.id()),
  },
});

/**
 * An admin converted the type of a published attribute (A8; plan ت۵). The two types are enum
 * values; no name, label or value is kept.
 */
const CONVERTED_TYPES = ['integer', 'decimal', 'select', 'multi-select'] as const;
export const AttributeDefinitionConvertedAudit = defineAuditAction({
  action: 'catalog.attribute-definition.converted',
  targetType: CATALOG_ATTRIBUTE_DEFINITION_TARGET,
  actors: ['authenticated'],
  before: { ...definitionShape, dataType: auditField.enumOf(CONVERTED_TYPES) },
  after: { ...definitionShape, dataType: auditField.enumOf(CONVERTED_TYPES) },
});

/**
 * An admin archived a published attribute (A8). For a `material` one the actor is the confirming
 * admin and the row names the request and its requester, as the revision that clears `material`.
 */
export const AttributeDefinitionArchivedAudit = defineAuditAction({
  action: 'catalog.attribute-definition.archived',
  targetType: CATALOG_ATTRIBUTE_DEFINITION_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['active'] as const), material: auditField.boolean() },
  after: {
    status: auditField.enumOf(['archived'] as const),
    relaxationRequestId: auditField.optional(auditField.id()),
    requestedByAccountId: auditField.optional(auditField.id()),
    requestId: auditField.optional(auditField.id()),
  },
});

/**
 * An admin merged an attribute into another (A8): the source is archived and points at the target.
 * `mappedValueCount` is how many of its values were mapped to a value of the target.
 */
export const AttributeDefinitionsMergedAudit = defineAuditAction({
  action: 'catalog.attribute-definition.merged',
  targetType: CATALOG_ATTRIBUTE_DEFINITION_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['active'] as const), material: auditField.boolean() },
  after: {
    status: auditField.enumOf(['archived'] as const),
    mergedIntoId: auditField.id(),
    mappedValueCount: auditField.integer(),
    requestId: auditField.optional(auditField.id()),
  },
});

const relaxationKind = auditField.enumOf([
  'clear-material',
  'archive',
  'remove-from-family',
] as const);

/**
 * An admin asked to relax a `material` attribute (catalog design 8.2): a different admin must
 * confirm before `expiresAt`. The target is the definition.
 */
export const AttributeRelaxationRequestedAudit = defineAuditAction({
  action: 'catalog.attribute-relaxation.requested',
  targetType: CATALOG_ATTRIBUTE_DEFINITION_TARGET,
  actors: ['authenticated'],
  after: {
    requestId: auditField.id(),
    kind: relaxationKind,
    definitionVersion: auditField.integer(),
    expiresAt: auditField.instant(),
  },
});

/**
 * A relaxation request was cancelled: by its requester, or because the definition was revised
 * while it was open (Q-K14; the actor is then the admin who saved that revision).
 */
export const AttributeRelaxationCancelledAudit = defineAuditAction({
  action: 'catalog.attribute-relaxation.cancelled',
  targetType: CATALOG_ATTRIBUTE_DEFINITION_TARGET,
  actors: ['authenticated'],
  after: {
    requestId: auditField.id(),
    reason: auditField.enumOf(['requester', 'definition-changed'] as const),
    requestedByAccountId: auditField.id(),
  },
});

/**
 * A relaxation request ran out of time unconfirmed: closed by the expiry job (system), or by the
 * unit of a new request for the same attribute (the admin asking again).
 */
export const AttributeRelaxationExpiredAudit = defineAuditAction({
  action: 'catalog.attribute-relaxation.expired',
  targetType: CATALOG_ATTRIBUTE_DEFINITION_TARGET,
  actors: ['authenticated', 'system'],
  after: { requestId: auditField.id(), requestedByAccountId: auditField.id() },
});

/** The audit target type of a platform category (categories package C3a). */
export const CATALOG_PLATFORM_CATEGORY_TARGET = 'catalog.platform-category';

const categoryEditStatus = auditField.enumOf(['active', 'hidden', 'archived'] as const);

/**
 * The audit target type of a category tree import (categories package C7a). The target id is
 * derived from the file's SHA-256 (see `importFileTargetId`), because the audit vocabulary has no
 * text field and the file hash is what the entry must carry.
 */
export const CATALOG_CATEGORY_TREE_IMPORT_TARGET = 'catalog.category-tree-import';

/**
 * An admin applied a category tree import file: counts and the format only. The file's SHA-256 is
 * the target id (its first 122 bits in a UUID v7 layout). No cell, name or slug is recorded; each
 * created or changed category has its own audit entry from the editor's use cases.
 */
export const CategoryTreeImportedAudit = defineAuditAction({
  action: 'catalog.category-tree.imported',
  targetType: CATALOG_CATEGORY_TREE_IMPORT_TARGET,
  actors: ['authenticated'],
  after: {
    format: auditField.enumOf(['csv', 'xlsx'] as const),
    rows: auditField.integer(),
    created: auditField.integer(),
    updated: auditField.integer(),
    unchanged: auditField.integer(),
    treeVersion: auditField.integer(),
  },
});

/** An admin added a category; it starts hidden (plan decision 5). Counts and flags only: no name, no slug. */
export const PlatformCategoryCreatedAudit = defineAuditAction({
  action: 'catalog.platform-category.created',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  after: {
    status: categoryEditStatus,
    level: auditField.integer(),
    localeCount: auditField.integer(),
  },
});

const categoryDetailsShape = {
  revisionNo: auditField.integer(),
  localeCount: auditField.integer(),
  showInMenu: auditField.boolean(),
  noindex: auditField.boolean(),
  seoTitleSet: auditField.boolean(),
  seoDescriptionSet: auditField.boolean(),
};

/** An admin saved the details of a category (names, descriptions, keywords, search-result fields, menu flag). */
export const PlatformCategoryDetailsChangedAudit = defineAuditAction({
  action: 'catalog.platform-category.details-changed',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  // Flags and counts only (review amendment): whether a search-result title or description is
  // set, never its text.
  before: categoryDetailsShape,
  after: categoryDetailsShape,
});

/**
 * A reviewer rejected, or its author withdrew, a category details edit in Admin Inbox › System
 * requests, and the details before came back as a new revision. `requestId` names the System
 * request.
 */
export const PlatformCategoryDetailsRevertedAudit = defineAuditAction({
  action: 'catalog.platform-category.details-reverted',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: categoryDetailsShape,
  after: { ...categoryDetailsShape, requestId: auditField.id() },
});

/**
 * The release gave a category its names in the Market's starting languages (`AddStartingNames`), as
 * the system. `languages` counts them; no text is recorded.
 */
export const PlatformCategoryStartingNamesAddedAudit = defineAuditAction({
  action: 'catalog.platform-category.starting-names-added',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['system'],
  after: { revisionNo: auditField.integer(), languages: auditField.integer() },
});

/** An admin moved a category up or down among its siblings. */
export const PlatformCategoryReorderedAudit = defineAuditAction({
  action: 'catalog.platform-category.reordered',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: { position: auditField.integer() },
  after: { position: auditField.integer(), requestId: auditField.optional(auditField.id()) },
});

/** An admin hid a category; `cascaded` counts the descendants hidden with it. */
export const PlatformCategoryHiddenAudit = defineAuditAction({
  action: 'catalog.platform-category.hidden',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: { status: categoryEditStatus },
  after: {
    status: categoryEditStatus,
    cascaded: auditField.integer(),
    requestId: auditField.optional(auditField.id()),
  },
});

/** An admin showed a category; `restored` counts the descendants shown again with it. */
export const PlatformCategoryShownAudit = defineAuditAction({
  action: 'catalog.platform-category.shown',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: { status: categoryEditStatus },
  after: { status: categoryEditStatus, restored: auditField.integer() },
});

/** An admin changed the URL name of a category; the old one redirects (the slug itself is not audited). */
export const PlatformCategorySlugChangedAudit = defineAuditAction({
  action: 'catalog.platform-category.slug-changed',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: { revisionNo: auditField.integer() },
  after: { revisionNo: auditField.integer() },
});

/** An admin discarded a category that was never shown (archived, never deleted). */
export const PlatformCategoryDiscardedAudit = defineAuditAction({
  action: 'catalog.platform-category.discarded',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: { status: categoryEditStatus },
  after: { status: categoryEditStatus, requestId: auditField.optional(auditField.id()) },
});

/**
 * An admin set, replaced or removed the image of a category (categories package C3c). The ids
 * only: the picture itself is never in the audit log. `imageId` is absent when there is none.
 */
export const PlatformCategoryImageChangedAudit = defineAuditAction({
  action: 'catalog.platform-category.image-changed',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: { imageId: auditField.optional(auditField.id()) },
  after: { imageId: auditField.optional(auditField.id()) },
});

/**
 * An admin set, changed or removed an age rule of a category (core group phase 4). The audit
 * vocabulary has no text field, so the region is its place in the Market's region list: 0 is the
 * whole Market, 1 the first region, and so on. `minimumAge` is absent when there was no rule (before)
 * or the rule was removed (after).
 */
export const PlatformCategoryAgeRuleChangedAudit = defineAuditAction({
  action: 'catalog.platform-category.age-rule-changed',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: { regionNo: auditField.integer(), minimumAge: auditField.optional(auditField.integer()) },
  after: { regionNo: auditField.integer(), minimumAge: auditField.optional(auditField.integer()) },
});

/**
 * An admin changed the related products picked for a PLATFORM product's page (related products
 * phase 5). Counts only: how many links before and after, and how many were added and removed (the
 * ids are in `catalog.product_links`).
 */
export const ProductLinksChangedAudit = defineAuditAction({
  action: 'catalog.product.links-changed',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  before: { linkCount: auditField.integer() },
  after: {
    linkCount: auditField.integer(),
    added: auditField.integer(),
    removed: auditField.integer(),
  },
});

/**
 * An admin set, changed or cleared the allergen preset of a category (diet and allergen DA3 part
 * 5b). Counts only: how many allergens the preset marked Contains and May contain before and after
 * (the allergen codes are in the table; the audit vocabulary has no text field).
 */
export const PlatformCategoryAllergenPresetChangedAudit = defineAuditAction({
  action: 'catalog.platform-category.allergen-preset-changed',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: { containsCount: auditField.integer(), mayContainCount: auditField.integer() },
  after: { containsCount: auditField.integer(), mayContainCount: auditField.integer() },
});

/**
 * An admin accepted that a product carries another tax category than its category gives (ADR-0073
 * decision 8; tax section PR 1.5), in the Products list; one accepted with the approval of a version
 * is on its decision. The row of `catalog.product_tax_acceptances` holds the two tax category codes
 * and the reason.
 */
export const ProductTaxDifferenceAcceptedAudit = defineAuditAction({
  action: 'catalog.product.tax-difference-accepted',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  after: {
    acceptanceId: auditField.id(),
    reasonGiven: auditField.boolean(),
  },
});

/** An admin took an accepted tax difference back: the product shows as different again. */
export const ProductTaxDifferenceReopenedAudit = defineAuditAction({
  action: 'catalog.product.tax-difference-reopened',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  before: { acceptanceId: auditField.id() },
});

/** The audit target type of a batch of tax corrections. */
export const CATALOG_TAX_CORRECTION_TARGET = 'catalog.product-tax-correction';

/**
 * An admin confirmed a batch of tax corrections with a two-step code (catalog design 4.3; tax section
 * PR 1.6). The batch and its items (`catalog.product_tax_corrections`) hold the reason, the products
 * and the tax category codes.
 */
export const ProductTaxCorrectionConfirmedAudit = defineAuditAction({
  action: 'catalog.product-tax-correction.confirmed',
  targetType: CATALOG_TAX_CORRECTION_TARGET,
  actors: ['authenticated'],
  after: {
    products: auditField.integer(),
    batchVersion: auditField.integer(),
    reasonGiven: auditField.boolean(),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/**
 * The worker published the `tax-override` revision of one product of a batch. It runs as the system;
 * `requestedBy` is the admin who confirmed the batch. The two insert-only revisions hold the tax
 * category before and after.
 */
export const ProductTaxCategoryOverriddenAudit = defineAuditAction({
  action: 'catalog.product.tax-category-overridden',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['system'],
  before: { revisionId: auditField.id() },
  after: {
    revisionId: auditField.id(),
    correctionId: auditField.id(),
    requestedBy: auditField.id(),
    /** The correction accepted that the product differs from its category. */
    differenceAccepted: auditField.boolean(),
  },
});

const TAX_RULE_SNAPSHOT = {
  choice: auditField.enumOf(TAX_RULE_CHOICES),
  version: auditField.integer(),
};

/**
 * An admin set the tax rule of a category (ADR-0073 decisions 8 and 10; tax section PR 1.3). The
 * versions name the insert-only rows of `catalog.category_tax_rule_revisions`, which hold the tax
 * category codes (the audit vocabulary has no text field) and the reason; version 0 is "never
 * set". The draft and its tree version are what the two-step code was given for.
 */
export const PlatformCategoryTaxRuleChangedAudit = defineAuditAction({
  action: 'catalog.platform-category.tax-rule-changed',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: TAX_RULE_SNAPSHOT,
  after: {
    ...TAX_RULE_SNAPSHOT,
    /** The live categories whose starting value changed, this one included. */
    categoriesChanged: auditField.integer(),
    reasonGiven: auditField.boolean(),
    draftId: auditField.id(),
    treeVersion: auditField.integer(),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/**
 * An admin moved a category with its subtree under a new parent (categories C4a; catalog design
 * 4.6, C-8: every move is an audited entry path). Ids, levels and counts only; the reason note is
 * on the category revision (`reasonGiven`), never here.
 */
export const PlatformCategoryMovedAudit = defineAuditAction({
  action: 'catalog.platform-category.moved',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: { parentId: auditField.optional(auditField.id()), level: auditField.integer() },
  after: {
    parentId: auditField.optional(auditField.id()),
    level: auditField.integer(),
    subtreeSize: auditField.integer(),
    tagsMarked: auditField.integer(),
    reasonGiven: auditField.boolean(),
    requestId: auditField.optional(auditField.id()),
    /**
     * The live categories that inherit another tax rule after the move, and the two-step code the
     * move spent for it (ADR-0073 decision 10.1). The undo of a reviewed move spends none.
     */
    taxCategoriesChanged: auditField.integer(),
    taxDraftId: auditField.optional(auditField.id()),
    stepUpSessionId: auditField.optional(auditField.id()),
    stepUpVerifiedAt: auditField.optional(auditField.instant()),
  },
});

/**
 * An admin started "Move products" on a category (C5a, decision 8): every published product that
 * names the source gets an admin revision naming the target. Ids, counts and the fact that a
 * reason was given; the reason text stays on the job.
 */
export const PlatformCategoryProductsMoveStartedAudit = defineAuditAction({
  action: 'catalog.platform-category.products-move-started',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: { products: auditField.integer() },
  after: {
    targetCategoryId: auditField.id(),
    jobId: auditField.id(),
    reasonGiven: auditField.boolean(),
    requestId: auditField.optional(auditField.id()),
  },
});

/**
 * The job of "Move products" published a `category-override` revision of a product (C5a). It runs
 * as the system; `requestedBy` is the admin who started the job.
 */
export const ProductCategoryOverriddenAudit = defineAuditAction({
  action: 'catalog.product.category-overridden',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['system'],
  before: { fromCategoryId: auditField.id() },
  after: {
    toCategoryId: auditField.id(),
    categoryCount: auditField.integer(),
    scope,
    jobId: auditField.id(),
    requestedBy: auditField.id(),
  },
});

/** An admin merged a category into another; its children moved there (C4a). */
export const PlatformCategoryMergedAudit = defineAuditAction({
  action: 'catalog.platform-category.merged',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: { status: categoryEditStatus },
  after: {
    mergedIntoId: auditField.id(),
    childrenMoved: auditField.integer(),
    activitiesRelinked: auditField.integer(),
    tagsMarked: auditField.integer(),
    reasonGiven: auditField.boolean(),
    requestId: auditField.optional(auditField.id()),
  },
});

/** An admin archived a category (terminal, plan decision 7) (C4a). */
export const PlatformCategoryArchivedAudit = defineAuditAction({
  action: 'catalog.platform-category.archived',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: { status: categoryEditStatus },
  after: {
    status: categoryEditStatus,
    activitiesUnlinked: auditField.integer(),
    tagsMarked: auditField.integer(),
    reasonGiven: auditField.boolean(),
    requestId: auditField.optional(auditField.id()),
  },
});

/** The audit target type of a culture (multi-culture package 1; ADR-0047). */
export const CATALOG_CULTURE_TARGET = 'catalog.culture';

const cultureStatus = auditField.enumOf(['draft', 'active', 'inactive'] as const);
/** `inherit` is a mark left to the nearest ancestor (or the default, "required"). */
const cultureMark = auditField.enumOf(['required', 'neutral', 'inherit'] as const);
const cultureVisible = auditField.enumOf(['shown', 'hidden', 'inherit'] as const);
/** A row's `visible` as the audit keeps it (null = inherit; ADR-0048 security review M2). */
export const cultureVisibleOf = (visible: boolean | null): 'shown' | 'hidden' | 'inherit' =>
  visible === null ? 'inherit' : visible ? 'shown' : 'hidden';

/** An admin defined a culture (a draft). Whether it names a required certification type, never the text. */
export const CultureCreatedAudit = defineAuditAction({
  action: 'catalog.culture.created',
  targetType: CATALOG_CULTURE_TARGET,
  actors: ['authenticated'],
  after: { status: cultureStatus, requiresCertification: auditField.boolean() },
});

/**
 * An admin edited a culture. Which parts changed, never the text. The required certification type
 * decides which Offers a certified culture shows (ADR-0047 decision 12), so a change of it and a
 * change of the default are recorded as their own flags.
 */
export const CultureEditedAudit = defineAuditAction({
  action: 'catalog.culture.edited',
  targetType: CATALOG_CULTURE_TARGET,
  actors: ['authenticated'],
  before: {
    status: cultureStatus,
    isDefault: auditField.boolean(),
    requiresCertification: auditField.boolean(),
  },
  after: {
    status: cultureStatus,
    isDefault: auditField.boolean(),
    requiresCertification: auditField.boolean(),
    namesChanged: auditField.boolean(),
    orderChanged: auditField.boolean(),
    badgeChanged: auditField.boolean(),
    requiredCertificationTypeChanged: auditField.boolean(),
  },
});

/** An admin set or cleared a culture's mark on a category branch (visibility and certification mark). */
export const CultureCategoryMarkChangedAudit = defineAuditAction({
  action: 'catalog.culture.category-mark-changed',
  targetType: CATALOG_CULTURE_TARGET,
  actors: ['authenticated'],
  before: {
    categoryId: auditField.id(),
    hadRow: auditField.boolean(),
    visible: cultureVisible,
    certificationMark: cultureMark,
  },
  after: {
    categoryId: auditField.id(),
    hasRow: auditField.boolean(),
    visible: cultureVisible,
    certificationMark: cultureMark,
  },
});

/** The audit target type of a brand (catalog brand package; attributes package A5). */
export const CATALOG_BRAND_TARGET = 'catalog.brand';

const brandStatus = auditField.enumOf(['draft', 'active', 'archived'] as const);
const brandOrigin = auditField.enumOf(['admin', 'seller'] as const);

/** An admin created an active brand. Ids, the origin and a status only: never the name. */
export const BrandCreatedAudit = defineAuditAction({
  action: 'catalog.brand.created',
  targetType: CATALOG_BRAND_TARGET,
  actors: ['authenticated'],
  after: { status: brandStatus, origin: brandOrigin },
});

/** A seller proposed a brand; it is a draft until an admin approves it. */
export const BrandProposedAudit = defineAuditAction({
  action: 'catalog.brand.proposed',
  targetType: CATALOG_BRAND_TARGET,
  actors: ['authenticated'],
  after: { status: brandStatus, origin: brandOrigin },
});

/**
 * An admin changed the content, search texts, header focus point or translations of a brand; which
 * parts changed, never the text (rows older than brands upgrade PR 3.1 have no last three flags).
 */
export const BrandEditedAudit = defineAuditAction({
  action: 'catalog.brand.edited',
  targetType: CATALOG_BRAND_TARGET,
  actors: ['authenticated'],
  before: { status: brandStatus },
  after: {
    status: brandStatus,
    nameChanged: auditField.boolean(),
    slugChanged: auditField.boolean(),
    summaryChanged: auditField.boolean(),
    originCountryChanged: auditField.boolean(),
    imagesChanged: auditField.boolean(),
    seoChanged: auditField.boolean(),
    focusChanged: auditField.boolean(),
    textsChanged: auditField.boolean(),
  },
});

/** An admin approved a draft brand, normally a seller's proposal. */
export const BrandApprovedAudit = defineAuditAction({
  action: 'catalog.brand.approved',
  targetType: CATALOG_BRAND_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['draft'] as const) },
  after: { status: auditField.enumOf(['active'] as const), proposedBySeller: auditField.boolean() },
});

/**
 * An admin archived a brand; it keeps its row and slug. Whether a reason was given, never its text
 * (the text is on the brand row), how many of the request's Market products were left without a
 * brand, and how many spellings were set free (brands upgrade PR 2.3; older rows have no counts).
 */
export const BrandArchivedAudit = defineAuditAction({
  action: 'catalog.brand.archived',
  targetType: CATALOG_BRAND_TARGET,
  actors: ['authenticated'],
  before: { status: brandStatus },
  after: {
    status: auditField.enumOf(['archived'] as const),
    reasonGiven: auditField.boolean(),
    productsUnlinked: auditField.integer(),
    spellingsFreed: auditField.integer(),
  },
});

/**
 * An admin restored an archived brand (brands upgrade PR 2.3): to `active`, or to `draft` for a
 * proposal that was never approved. How many of its spellings came back; its products do not.
 */
export const BrandRestoredAudit = defineAuditAction({
  action: 'catalog.brand.restored',
  targetType: CATALOG_BRAND_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['archived'] as const) },
  after: {
    status: auditField.enumOf(['draft', 'active'] as const),
    spellingsBack: auditField.integer(),
  },
});

/**
 * An admin merged brands into this one (the target). Counts only: how many brands, how many
 * products moved and how many spellings were added.
 */
export const BrandMergedAudit = defineAuditAction({
  action: 'catalog.brand.merged',
  targetType: CATALOG_BRAND_TARGET,
  actors: ['authenticated'],
  after: {
    sourceCount: auditField.integer(),
    productsMoved: auditField.integer(),
    aliasesAdded: auditField.integer(),
  },
});

/**
 * A merge archived this brand into another (the source's own row, brands upgrade PR 2.1;
 * FE-20261219-brands-history-merged-source). The target is the brand's own `merged_into_id`; the
 * row holds the status before and after and how many of the request's Market products moved.
 */
export const BrandMergedIntoAudit = defineAuditAction({
  action: 'catalog.brand.merged-into',
  targetType: CATALOG_BRAND_TARGET,
  actors: ['authenticated'],
  before: { status: brandStatus },
  after: { status: auditField.enumOf(['archived'] as const), productsMoved: auditField.integer() },
});

/**
 * An admin undid a merge in the request's Market (brands upgrade PR 2.1), written on both brands:
 * `side` says which one this row belongs to, `productsBack` how many products went back,
 * `productsKept` how many stay on the target (published again since), and `brandBack` whether the
 * source came back (the last Market to undo). Counts and codes only.
 */
export const BrandMergeUndoneAudit = defineAuditAction({
  action: 'catalog.brand.merge-undone',
  targetType: CATALOG_BRAND_TARGET,
  actors: ['authenticated'],
  after: {
    side: auditField.enumOf(['source', 'target'] as const),
    productsBack: auditField.integer(),
    productsKept: auditField.integer(),
    brandBack: auditField.boolean(),
  },
});

/** The audit target type of a brand picture (brands v2 phase 2). */
export const CATALOG_BRAND_IMAGE_TARGET = 'catalog.brand-image';

/** An admin uploaded a brand picture (not yet shown anywhere until a brand is saved with it). */
export const BrandImageUploadedAudit = defineAuditAction({
  action: 'catalog.brand-image.uploaded',
  targetType: CATALOG_BRAND_IMAGE_TARGET,
  actors: ['authenticated'],
  after: { slot: auditField.enumOf(['logo', 'header'] as const) },
});

/**
 * An admin changed the other spellings (aliases) of a brand. Counts only, never a spelling: how many
 * were added and removed, and how many published products the added ones linked to the brand.
 */
export const BrandAliasesChangedAudit = defineAuditAction({
  action: 'catalog.brand.aliases-changed',
  targetType: CATALOG_BRAND_TARGET,
  actors: ['authenticated'],
  after: {
    added: auditField.integer(),
    removed: auditField.integer(),
    productsLinked: auditField.integer(),
  },
});

/** An admin decided that the brands of a merge-queue group are different brands. One row per brand. */
export const BrandMergeDismissedAudit = defineAuditAction({
  action: 'catalog.brand.merge-dismissed',
  targetType: CATALOG_BRAND_TARGET,
  actors: ['authenticated'],
  after: { groupSize: auditField.integer() },
});

/** The audit target type of a brand text an admin set aside (brands v2 phase 3, Unlinked names). */
export const CATALOG_IGNORED_BRAND_NAME_TARGET = 'catalog.ignored-brand-name';

/**
 * An admin set an unlinked brand text aside ("Ignore" on the Unlinked names page). The count of
 * products it had, never the text.
 */
export const BrandNameIgnoredAudit = defineAuditAction({
  action: 'catalog.brand-name.ignored',
  targetType: CATALOG_IGNORED_BRAND_NAME_TARGET,
  actors: ['authenticated'],
  after: { productCount: auditField.integer() },
});

/** The audit target type of a per-seller category exception (business activities v2 phase 4). */
export const CATALOG_SELLER_CATEGORY_EXCEPTION_TARGET = 'catalog.seller-category-exception';

const exceptionFields = {
  sellerId: auditField.id(),
  categoryId: auditField.id(),
  endsAt: auditField.optional(auditField.instant()),
};

/** An admin opened a category branch for one seller outside the seller's business activities. */
export const SellerCategoryExceptionAddedAudit = defineAuditAction({
  action: 'catalog.seller-category-exception.added',
  targetType: CATALOG_SELLER_CATEGORY_EXCEPTION_TARGET,
  actors: ['authenticated'],
  after: exceptionFields,
});

/** An admin removed a per-seller category exception. */
export const SellerCategoryExceptionRemovedAudit = defineAuditAction({
  action: 'catalog.seller-category-exception.removed',
  targetType: CATALOG_SELLER_CATEGORY_EXCEPTION_TARGET,
  actors: ['authenticated'],
  before: exceptionFields,
});

/** An admin brought a set-aside brand text back to the Open view ("Stop ignoring"). */
export const BrandNameUnignoredAudit = defineAuditAction({
  action: 'catalog.brand-name.unignored',
  targetType: CATALOG_IGNORED_BRAND_NAME_TARGET,
  actors: ['authenticated'],
  after: { productCount: auditField.integer() },
});

/** The audit target type of a feature set, stored as an attribute family (package A4). */
export const CATALOG_ATTRIBUTE_FAMILY_TARGET = 'catalog.attribute-family';

/** What the audit keeps of a feature set revision: counts, never a name. */
const familyShape = {
  revisionNo: auditField.integer(),
  groupCount: auditField.integer(),
  attributeCount: auditField.integer(),
  requiredCount: auditField.integer(),
  recommendedCount: auditField.integer(),
  optionalCount: auditField.integer(),
};

/** An admin created a feature set (A4). */
export const AttributeFamilyCreatedAudit = defineAuditAction({
  action: 'catalog.attribute-family.created',
  targetType: CATALOG_ATTRIBUTE_FAMILY_TARGET,
  actors: ['authenticated'],
  after: { ...familyShape, requestId: auditField.optional(auditField.id()) },
});

/**
 * An admin saved a new revision of a feature set (A4; catalog design 8.2). `requiredRelaxed`
 * counts the fields that were required and no longer are, dropped or lowered: a relaxation the
 * audit must show. Removing a `material` attribute is not an edit (it needs the two-person
 * request), so it never reaches this row.
 */
export const AttributeFamilyRevisedAudit = defineAuditAction({
  action: 'catalog.attribute-family.revised',
  targetType: CATALOG_ATTRIBUTE_FAMILY_TARGET,
  actors: ['authenticated'],
  before: familyShape,
  after: { ...familyShape, requiredRelaxed: auditField.integer() },
});

/** The audit target type of an attribute import run (attributes package A9). */
export const CATALOG_ATTRIBUTE_IMPORT_TARGET = 'catalog.attribute-import';

/**
 * An admin ran an attribute or value import (A9) after its diff preview. One row per run, written
 * after the rows were applied through the editor use cases (each of which also wrote its own
 * `catalog.attribute-definition.*` row). The target is an id made for the run. Counts and the file
 * kind only: the audit vocabulary has no text field, so no code, name or label of the file is here.
 */
export const AttributeImportRanAudit = defineAuditAction({
  action: 'catalog.attribute-import.ran',
  targetType: CATALOG_ATTRIBUTE_IMPORT_TARGET,
  actors: ['authenticated'],
  after: {
    kind: auditField.enumOf(['attributes', 'values'] as const),
    skipErrors: auditField.boolean(),
    rows: auditField.integer(),
    created: auditField.integer(),
    updated: auditField.integer(),
    unchanged: auditField.integer(),
    failed: auditField.integer(),
    skipped: auditField.integer(),
  },
});

/** The audit target type of a seller's value suggestion (attributes plan, package A5). */
export const CATALOG_ATTRIBUTE_SUGGESTION_TARGET = 'catalog.attribute-value-suggestion';

/** A seller suggested a new value for a select attribute. Ids only: never the text they typed. */
export const AttributeValueSuggestedAudit = defineAuditAction({
  action: 'catalog.attribute-value-suggestion.suggested',
  targetType: CATALOG_ATTRIBUTE_SUGGESTION_TARGET,
  actors: ['authenticated'],
  after: { definitionId: auditField.id(), productId: auditField.id() },
});

/**
 * An admin approved (a value was added: its revision is audited as
 * `catalog.attribute-definition.revised`), mapped or rejected a suggestion. Neither the seller's
 * text, the value's labels nor the reason is kept here.
 */
export const AttributeValueSuggestionDecidedAudit = defineAuditAction({
  action: 'catalog.attribute-value-suggestion.decided',
  targetType: CATALOG_ATTRIBUTE_SUGGESTION_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['open'] as const) },
  after: {
    status: auditField.enumOf(['approved', 'mapped', 'rejected'] as const),
    definitionId: auditField.id(),
    sellerId: auditField.id(),
  },
});

/** The audit target type of a seller's request for a new variant (variants V7). */
export const CATALOG_VARIANT_REQUEST_TARGET = 'catalog.variant-request';

/** A seller asked for a new variant. Ids only: the option values name nothing a seller typed. */
export const VariantRequestedAudit = defineAuditAction({
  action: 'catalog.variant-request.requested',
  targetType: CATALOG_VARIANT_REQUEST_TARGET,
  actors: ['authenticated'],
  after: { offerId: auditField.id(), productId: auditField.id() },
});

/** An admin approved, mapped or declined a request. The reason is kept on the request only. */
export const VariantRequestDecidedAudit = defineAuditAction({
  action: 'catalog.variant-request.decided',
  targetType: CATALOG_VARIANT_REQUEST_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['open'] as const) },
  after: {
    status: auditField.enumOf(['approved', 'mapped', 'declined'] as const),
    productId: auditField.id(),
    sellerId: auditField.id(),
  },
});

/** The audit target type of a seller's tag suggestion (product tags package T5). */
export const CATALOG_TOPIC_SUGGESTION_TARGET = 'catalog.topic-suggestion';

/** A seller suggested a new tag. Ids only: never the text they typed. */
export const TopicSuggestedAudit = defineAuditAction({
  action: 'catalog.topic-suggestion.suggested',
  targetType: CATALOG_TOPIC_SUGGESTION_TARGET,
  actors: ['authenticated'],
  after: { productId: auditField.id() },
});

/**
 * An admin approved (a topic was created from it), mapped or rejected a tag suggestion. Neither
 * the seller's text nor the reason is kept here.
 */
export const TopicSuggestionDecidedAudit = defineAuditAction({
  action: 'catalog.topic-suggestion.decided',
  targetType: CATALOG_TOPIC_SUGGESTION_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['open'] as const) },
  after: {
    status: auditField.enumOf(['approved', 'mapped', 'rejected'] as const),
    topicId: auditField.optional(auditField.id()),
    sellerId: auditField.id(),
  },
});

/** The audit target type of a category's attribute links (A4, categories C8). */
export const CATALOG_CATEGORY_LINKS_TARGET = 'catalog.category';

/** What the audit keeps of a category's links: counts and a flag, never a code or a name. */
const linkShape = {
  revisionNo: auditField.integer(),
  hasFeatureSet: auditField.boolean(),
  filterCount: auditField.integer(),
};

/**
 * An admin changed the feature set or the filter list a category holds (A4). The first link of a
 * category is recorded with `revisionNo` 0 before it.
 */
export const CategoryAttributesChangedAudit = defineAuditAction({
  action: 'catalog.category-attributes.changed',
  targetType: CATALOG_CATEGORY_LINKS_TARGET,
  actors: ['authenticated'],
  before: linkShape,
  after: linkShape,
});

/**
 * A reviewer rejected, or its author withdrew, a change of a category's feature set or filters in
 * Admin Inbox › System requests, and the links before came back as a new revision. `requestId`
 * names the System request.
 */
export const CategoryAttributesRevertedAudit = defineAuditAction({
  action: 'catalog.category-attributes.reverted',
  targetType: CATALOG_CATEGORY_LINKS_TARGET,
  actors: ['authenticated'],
  before: linkShape,
  after: { ...linkShape, requestId: auditField.id() },
});

/** The audit target type of an "Email sellers" request: the seller asked. */
export const CATALOG_MISSING_DETAILS_EMAIL_TARGET = 'catalog.missing-details-email';

/**
 * An admin asked one seller, from the Missing details report, to fill in required details (A4-4).
 * Ids and counts only: no address, no product name, no mail text. `productCount` is the products
 * named in the mail; `skippedCount` those left out because the seller was asked about them in the
 * last 7 days.
 */
export const MissingDetailsEmailRequestedAudit = defineAuditAction({
  action: 'catalog.missing-details-email.requested',
  targetType: CATALOG_MISSING_DETAILS_EMAIL_TARGET,
  actors: ['authenticated'],
  after: { productCount: auditField.integer(), skippedCount: auditField.integer() },
});

/** The audit target type of a variant type's display settings (variants V6): the definition. */
export const CATALOG_VARIANT_TYPE_TARGET = 'catalog.variant-type';

/** What the audit keeps of variant type settings: codes and counts, never a colour or a text. */
const variantTypeShape = {
  revisionNo: auditField.integer(),
  displayStyle: auditField.enumOf(['buttons', 'swatches', 'dropdown'] as const),
  optionOrder: auditField.enumOf(['manual', 'alphabetical', 'by-size'] as const),
  swatchCount: auditField.integer(),
  sellerHelpCount: auditField.integer(),
};

/**
 * An admin changed how buyers choose a variant type (variants V6). `before` is the stored settings
 * or the defaults (revision 0) when none were stored.
 */
export const VariantTypeSettingsChangedAudit = defineAuditAction({
  action: 'catalog.variant-type.settings-changed',
  targetType: CATALOG_VARIANT_TYPE_TARGET,
  actors: ['authenticated'],
  before: variantTypeShape,
  after: variantTypeShape,
});

/** The audit target types of seller category proposals and shelves (categories C9a). */
export const CATALOG_CATEGORY_PROPOSAL_TARGET = 'catalog.category-proposal';
export const CATALOG_SELLER_CATEGORY_TARGET = 'catalog.seller-category';

/** A seller proposed a shelf under a platform category. Ids and a count, never the names. */
export const CategoryProposedAudit = defineAuditAction({
  action: 'catalog.category-proposal.proposed',
  targetType: CATALOG_CATEGORY_PROPOSAL_TARGET,
  actors: ['authenticated'],
  after: { parentId: auditField.id(), localeCount: auditField.integer() },
});

/** An admin approved a proposal: the shelf it created. Ids only, never the names. */
export const CategoryProposalApprovedAudit = defineAuditAction({
  action: 'catalog.category-proposal.approved',
  targetType: CATALOG_CATEGORY_PROPOSAL_TARGET,
  actors: ['authenticated'],
  after: { sellerId: auditField.id(), sellerCategoryId: auditField.id() },
});

/** An admin rejected a proposal with a prepared reason (a code, never text). */
export const CategoryProposalRejectedAudit = defineAuditAction({
  action: 'catalog.category-proposal.rejected',
  targetType: CATALOG_CATEGORY_PROPOSAL_TARGET,
  actors: ['authenticated'],
  after: {
    sellerId: auditField.id(),
    reasonCode: auditField.enumOf([
      'already-exists',
      'too-narrow',
      'too-broad',
      'misleading',
      'not-sold-here',
      'other',
    ] as const),
  },
});

/** A proposal was cancelled by the seller, or by the system when SEL-26 was switched off. */
export const CategoryProposalCancelledAudit = defineAuditAction({
  action: 'catalog.category-proposal.cancelled',
  targetType: CATALOG_CATEGORY_PROPOSAL_TARGET,
  actors: ['authenticated', 'system'],
  after: {
    sellerId: auditField.id(),
    reasonCode: auditField.enumOf(['seller-cancelled', 'permission-revoked'] as const),
  },
});

/** An admin promoted a shelf into the platform tree (same id, created hidden). */
export const SellerCategoryPromotedAudit = defineAuditAction({
  action: 'catalog.seller-category.promoted',
  targetType: CATALOG_SELLER_CATEGORY_TARGET,
  actors: ['authenticated'],
  after: {
    sellerId: auditField.id(),
    parentId: auditField.id(),
    level: auditField.integer(),
    offersCleared: auditField.integer(),
  },
});

/** An admin merged a shelf into a platform category; the shelf left the seller's Offers. */
export const SellerCategoryMergedAudit = defineAuditAction({
  action: 'catalog.seller-category.merged',
  targetType: CATALOG_SELLER_CATEGORY_TARGET,
  actors: ['authenticated'],
  after: {
    sellerId: auditField.id(),
    categoryId: auditField.id(),
    offersCleared: auditField.integer(),
  },
});

/** The Offer a decision of the Offer review policy is about. */
export const CATALOG_OFFER_TARGET = 'catalog.offer';

/**
 * The Offer review policy decided a seller's submit or an edit of a live Offer (ADR-0051; design
 * catalog/offer-approval 6; slice 2c): queued (held) with its reasons, or published (applied) at
 * once with none. The policy version explains it.
 */
export const OfferReviewReferredAudit = defineAuditAction({
  action: 'catalog.offer.review-referred',
  targetType: CATALOG_OFFER_TARGET,
  actors: ['authenticated'],
  after: {
    trigger: auditField.enumOf(['first-publication', 'edit'] as const),
    outcome: auditField.enumOf(['queued', 'published'] as const),
    reasons: auditField.listOf(
      auditField.enumOf(OFFER_REVIEW_REASONS),
      OFFER_REVIEW_REASONS.length,
    ),
    policyVersion: auditField.integer(),
    /**
     * A first publication published at once: whether the keyed sample drew it for the
     * post-publication review (slice 6). Absent on a queued Offer and on edits.
     */
    sampled: auditField.optional(auditField.boolean()),
  },
});

const changeFields = auditField.listOf(
  auditField.enumOf(OFFER_CHANGE_FIELDS),
  OFFER_CHANGE_FIELDS.length,
);

/**
 * The held handling value of a change as its audit code, or null when the change leaves handling
 * (Hassan N1 on PR #1350): a closed enum, never text.
 */
const changeHandling = auditField.optional(auditField.enumOf(OFFER_HANDLING_AUDIT_CODES));

/**
 * An edit of a live Offer was held for review (slice 2c): the change's id, the watched fields it
 * holds, the held handling value (an enum) and the policy's reasons. Never the description. The
 * requested certification type codes are a vocabulary the audit kinds cannot hold (no `enumOf`
 * of a list that grows at run time): they stay on the change row, whose proposed columns no one
 * can change (`offer_pending_changes` trigger), and `changeId` names it. The seller is the actor.
 */
export const OfferChangeHeldAudit = defineAuditAction({
  action: 'catalog.offer-change.held',
  targetType: CATALOG_OFFER_TARGET,
  actors: ['authenticated'],
  after: {
    changeId: auditField.id(),
    fields: changeFields,
    handling: changeHandling,
    reasons: auditField.listOf(
      auditField.enumOf(OFFER_REVIEW_REASONS),
      OFFER_REVIEW_REASONS.length,
    ),
    policyVersion: auditField.integer(),
  },
});

/**
 * An admin approved a held change: its fields are live now. Records the handling that went live
 * (an enum) and the ids of the tags the approval added (each tag row holds its type code). The
 * note and the description are never audited.
 */
export const OfferChangeApprovedAudit = defineAuditAction({
  action: 'catalog.offer-change.approved',
  targetType: CATALOG_OFFER_TARGET,
  actors: ['authenticated'],
  after: {
    changeId: auditField.id(),
    fields: changeFields,
    handling: changeHandling,
    addedTagIds: auditField.listOf(auditField.id(), MAX_PROPOSED_TAG_TYPES),
  },
});

/** An admin sent a held change back to the seller with a note (never audited). */
export const OfferChangeChangesRequestedAudit = defineAuditAction({
  action: 'catalog.offer-change.changes-requested',
  targetType: CATALOG_OFFER_TARGET,
  actors: ['authenticated'],
  after: { changeId: auditField.id(), fields: changeFields },
});

/** An admin rejected a held change with a note (never audited); the live Offer stays. */
export const OfferChangeRejectedAudit = defineAuditAction({
  action: 'catalog.offer-change.rejected',
  targetType: CATALOG_OFFER_TARGET,
  actors: ['authenticated'],
  after: { changeId: auditField.id(), fields: changeFields },
});

/** The seller withdrew their held change; the live Offer stays. */
export const OfferChangeWithdrawnAudit = defineAuditAction({
  action: 'catalog.offer-change.withdrawn',
  targetType: CATALOG_OFFER_TARGET,
  actors: ['authenticated'],
  after: { changeId: auditField.id(), fields: changeFields },
});

/** A held change was set aside: a new edit replaced it, or the Offer was deleted. */
export const OfferChangeSupersededAudit = defineAuditAction({
  action: 'catalog.offer-change.superseded',
  targetType: CATALOG_OFFER_TARGET,
  actors: ['authenticated'],
  after: {
    changeId: auditField.id(),
    fields: changeFields,
    cause: auditField.enumOf(OFFER_CHANGE_SUPERSEDED_CAUSES),
  },
});

/**
 * The audit target type of a seller's Offer review standing (slice 4); the target id is the
 * seller id (one standing per Market and seller).
 */
export const CATALOG_SELLER_REVIEW_TARGET = 'catalog.seller-review-standing';

/**
 * A seller reached its probation target and is Trusted (slice 4): stamped by an admin's approval
 * of a first publication, or by the seller's submit when N was lowered under its count. Numbers
 * only.
 */
export const SellerReviewTrustedAudit = defineAuditAction({
  action: 'catalog.seller-review.trusted',
  targetType: CATALOG_SELLER_REVIEW_TARGET,
  actors: ['authenticated'],
  after: { epoch: auditField.integer(), count: auditField.integer(), target: auditField.integer() },
});

/**
 * A misconduct take-down revoked the seller's Trusted (slice 6): a new epoch with the
 * after-misconduct target, count 0.
 */
export const SellerReviewTrustRevokedAudit = defineAuditAction({
  action: 'catalog.seller-review.trust-revoked',
  targetType: CATALOG_SELLER_REVIEW_TARGET,
  actors: ['authenticated'],
  after: { epoch: auditField.integer() },
});

/**
 * An admin approved an Offer on the post-publication review list (slice 6): the row is closed and
 * the Offer stays as it is. The note is never audited.
 */
export const OfferPostReviewApprovedAudit = defineAuditAction({
  action: 'catalog.offer.post-review-approved',
  targetType: CATALOG_OFFER_TARGET,
  actors: ['authenticated'],
  after: { postReviewId: auditField.id() },
});

/**
 * An admin took a published Offer down after publication (slice 6): off sale, Changes needed,
 * with an Offer change reason code; `misconduct` revoked the seller's Trusted in the same unit.
 * The note is never audited.
 */
export const OfferTakenDownAudit = defineAuditAction({
  action: 'catalog.offer.taken-down',
  targetType: CATALOG_OFFER_TARGET,
  actors: ['authenticated'],
  after: {
    postReviewId: auditField.id(),
    reasonCode: auditField.enumOf(OFFER_CHANGE_REASONS),
    misconduct: auditField.boolean(),
  },
});

/** A second Changes needed in a row restarted a seller's probation: the new epoch, count 0. */
export const SellerReviewRestartedAudit = defineAuditAction({
  action: 'catalog.seller-review.restarted',
  targetType: CATALOG_SELLER_REVIEW_TARGET,
  actors: ['authenticated'],
  after: { epoch: auditField.integer() },
});

/**
 * An admin switched a platform category's "always review" flag (R7, slice 4). Booleans only: the
 * reason is kept in `catalog.category_offer_review_changes` with the same unit and instant.
 * `stepUpVerifiedAt` is when the admin's two-step code spent by the change was verified.
 */
export const CategoryOfferReviewChangedAudit = defineAuditAction({
  action: 'catalog.category.offer-review-changed',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: { on: auditField.boolean() },
  after: { on: auditField.boolean(), stepUpVerifiedAt: auditField.optional(auditField.instant()) },
});

/** An admin switched a platform category's Offer review stop (R0); as above. */
export const CategoryReviewStopChangedAudit = defineAuditAction({
  action: 'catalog.category.review-stop-changed',
  targetType: CATALOG_PLATFORM_CATEGORY_TARGET,
  actors: ['authenticated'],
  before: { on: auditField.boolean() },
  after: { on: auditField.boolean(), stepUpVerifiedAt: auditField.optional(auditField.instant()) },
});

/** The audit target type of the Market's photo studio settings (the id is always `market`). */
export const CATALOG_PHOTO_STUDIO_TARGET = 'catalog.photo-studio';

const CUTOUT_SNAPSHOT = {
  /** The studio settings version; 0 is the built-in defaults. */
  version: auditField.integer(),
  mode: auditField.enumOf(['off', 'local-cpu'] as const),
  dailyCap: auditField.integer(),
};

/**
 * An admin changed the Market's photo cutout switch or its daily cap (photo studio phase 2c-1). A
 * change with a two-step code names when it was verified; switching off alone has none.
 */
export const PhotoCutoutChangedAudit = defineAuditAction({
  action: 'catalog.photo-studio.cutout-changed',
  targetType: CATALOG_PHOTO_STUDIO_TARGET,
  targetId: auditField.enumOf(['market'] as const),
  actors: ['authenticated'],
  before: CUTOUT_SNAPSHOT,
  after: { ...CUTOUT_SNAPSHOT, stepUpVerifiedAt: auditField.optional(auditField.instant()) },
});

const STUDIO_SNAPSHOT = {
  /** The studio settings version; 0 is the built-in defaults. */
  version: auditField.integer(),
  enabled: auditField.boolean(),
  /** The background colour as the integer 0xRRGGBB (audit fields hold no free text). */
  backgroundRgb: auditField.integer(),
  fillPercent: auditField.integer(),
  shadowStrength: auditField.integer(),
  retouchStrength: auditField.integer(),
  /** The invisible mark on (photo studio 3g); absent in the rows written before it. */
  invisibleMark: auditField.optional(auditField.boolean()),
};

/**
 * An admin changed the Market's photo studio settings (photo studio phase 3a): the studio on or
 * off, the background, the fill, the shadow, the retouch or the invisible mark (3g). A change with a two-step code names
 * when it was verified; switching the studio off alone has none.
 */
export const PhotoStudioSettingsChangedAudit = defineAuditAction({
  action: 'catalog.photo-studio.settings-changed',
  targetType: CATALOG_PHOTO_STUDIO_TARGET,
  targetId: auditField.enumOf(['market'] as const),
  actors: ['authenticated'],
  before: STUDIO_SNAPSHOT,
  after: { ...STUDIO_SNAPSHOT, stepUpVerifiedAt: auditField.optional(auditField.instant()) },
});

/**
 * An admin started Re-process all of the Market's photos (photo studio phase 3b): how many photos
 * waited for the current settings version, and how many this press asked to queue (the press cap),
 * with when the two-step code was verified.
 */
export const PhotoStudioReprocessStartedAudit = defineAuditAction({
  action: 'catalog.photo-studio.reprocess-started',
  targetType: CATALOG_PHOTO_STUDIO_TARGET,
  targetId: auditField.enumOf(['market'] as const),
  actors: ['authenticated'],
  before: { version: auditField.integer(), waiting: auditField.integer() },
  after: {
    version: auditField.integer(),
    requested: auditField.integer(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/**
 * An admin approved the food facts of a product on the Diet review queue (diet and allergen DA2):
 * its permissive facts ("free from", diet labels) show from now on. Ids only.
 */
export const DietReviewApprovedAudit = defineAuditAction({
  action: 'catalog.product.diet-review-approved',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  after: { dietReviewId: auditField.id() },
});

/**
 * An admin rejected the food facts of a product on the Diet review queue (DA2): its permissive
 * facts stay hidden. The reason code; the note is never audited.
 */
export const DietReviewRejectedAudit = defineAuditAction({
  action: 'catalog.product.diet-review-rejected',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  after: {
    dietReviewId: auditField.id(),
    rejectReason: auditField.enumOf(DIET_REVIEW_REJECT_REASONS),
  },
});

/**
 * A reviewer published a version of a seller's product (Audit log upgrade, PR 4.1). The version, and
 * whether it was published with a tax category other than its category's; the reviewer's reason for
 * that is text and stays with the decision, never here.
 */
export const ProductVersionApprovedAudit = defineAuditAction({
  action: 'catalog.product.version-approved',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  after: { revisionId: auditField.id(), taxCategoryDiffers: auditField.boolean() },
});

/** A reviewer sent a version of a seller's product back (PR 4.1): the version and the reason code. */
export const ProductChangesRequestedAudit = defineAuditAction({
  action: 'catalog.product.changes-requested',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  after: { revisionId: auditField.id(), reasonCode: auditField.enumOf(PRODUCT_CHANGE_REASONS) },
});

/** A reviewer took a photo of a product down for good (PR 4.1): the photo and the reason code. */
export const ProductImageTakenDownAudit = defineAuditAction({
  action: 'catalog.product.image-taken-down',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  after: { imageId: auditField.id(), reasonCode: auditField.enumOf(IMAGE_TAKEDOWN_REASONS) },
});

/** An admin started a PLATFORM product (PR 4.1): the product itself does not keep who made it. */
export const ProductDraftCreatedAudit = defineAuditAction({
  action: 'catalog.product.draft-created',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  after: { variantCount: auditField.integer() },
});

/** An admin dropped a PLATFORM product that was never published (PR 4.1). */
export const ProductDraftDiscardedAudit = defineAuditAction({
  action: 'catalog.product.draft-discarded',
  targetType: CATALOG_PRODUCT_TARGET,
  actors: ['authenticated'],
  before: { discarded: auditField.boolean() },
  after: { discarded: auditField.boolean() },
});

/**
 * A seller recorded or took back the declaration that an Offer is the sealed original of its maker
 * (ADR-0012; PR 4.1): a claim may stand on it, so who declared it is in the log.
 */
export const OfferAttestationRecordedAudit = defineAuditAction({
  action: 'catalog.offer.attestation-recorded',
  targetType: 'catalog.offer',
  actors: ['authenticated'],
  after: { attested: auditField.boolean() },
});

export const CATALOG_AUDIT_ACTIONS = [
  ProductVersionApprovedAudit,
  ProductChangesRequestedAudit,
  ProductImageTakenDownAudit,
  ProductDraftCreatedAudit,
  ProductDraftDiscardedAudit,
  OfferAttestationRecordedAudit,
  ProductPausedAudit,
  ProductResumedAudit,
  ProductWithdrawnAudit,
  ProductRetiredAudit,
  ProductTypeChangedAudit,
  PlatformImportStartedAudit,
  OwnImportStartedAudit,
  SavedFilterSharedAudit,
  SavedFilterChangedAudit,
  SavedFilterRemovedAudit,
  AttributeDefinitionCreatedAudit,
  AttributeDefinitionRevisedAudit,
  AttributeDefinitionRevertedAudit,
  AttributeStartingNamesAddedAudit,
  AttributeDefinitionPublishedAudit,
  AttributeDefinitionDiscardedAudit,
  AttributeValuesMergedAudit,
  AttributeDefinitionConvertedAudit,
  AttributeDefinitionArchivedAudit,
  AttributeDefinitionsMergedAudit,
  AttributeRelaxationRequestedAudit,
  AttributeRelaxationCancelledAudit,
  AttributeRelaxationExpiredAudit,
  CategoryTreeImportedAudit,
  PlatformCategoryCreatedAudit,
  PlatformCategoryDetailsChangedAudit,
  PlatformCategoryDetailsRevertedAudit,
  PlatformCategoryStartingNamesAddedAudit,
  PlatformCategoryReorderedAudit,
  PlatformCategoryHiddenAudit,
  PlatformCategoryShownAudit,
  PlatformCategorySlugChangedAudit,
  PlatformCategoryDiscardedAudit,
  PlatformCategoryImageChangedAudit,
  PlatformCategoryAgeRuleChangedAudit,
  PlatformCategoryAllergenPresetChangedAudit,
  PlatformCategoryTaxRuleChangedAudit,
  ProductLinksChangedAudit,
  ProductTaxDifferenceAcceptedAudit,
  ProductTaxDifferenceReopenedAudit,
  ProductTaxCorrectionConfirmedAudit,
  ProductTaxCategoryOverriddenAudit,
  ProductImageDeletedAudit,
  ProductImageStudioChoiceAudit,
  ProductImageStudioReprocessAudit,
  ProductImageOriginalForcedAudit,
  ProductImageLooksFineAudit,
  PlatformCategoryMovedAudit,
  PlatformCategoryProductsMoveStartedAudit,
  ProductCategoryOverriddenAudit,
  PlatformCategoryMergedAudit,
  PlatformCategoryArchivedAudit,
  BrandCreatedAudit,
  BrandProposedAudit,
  BrandEditedAudit,
  CultureCreatedAudit,
  CultureEditedAudit,
  CultureCategoryMarkChangedAudit,
  BrandApprovedAudit,
  BrandArchivedAudit,
  BrandRestoredAudit,
  BrandMergedAudit,
  BrandMergedIntoAudit,
  BrandMergeUndoneAudit,
  BrandMergeDismissedAudit,
  BrandImageUploadedAudit,
  BrandAliasesChangedAudit,
  BrandNameIgnoredAudit,
  BrandNameUnignoredAudit,
  SellerCategoryExceptionAddedAudit,
  SellerCategoryExceptionRemovedAudit,
  AttributeFamilyCreatedAudit,
  AttributeFamilyRevisedAudit,
  AttributeImportRanAudit,
  AttributeValueSuggestedAudit,
  AttributeValueSuggestionDecidedAudit,
  TopicSuggestedAudit,
  TopicSuggestionDecidedAudit,
  CategoryAttributesChangedAudit,
  CategoryAttributesRevertedAudit,
  MissingDetailsEmailRequestedAudit,
  VariantTypeSettingsChangedAudit,
  VariantRequestedAudit,
  VariantRequestDecidedAudit,
  CategoryProposedAudit,
  CategoryProposalApprovedAudit,
  CategoryProposalRejectedAudit,
  CategoryProposalCancelledAudit,
  SellerCategoryPromotedAudit,
  SellerCategoryMergedAudit,
  OfferReviewReferredAudit,
  OfferChangeHeldAudit,
  OfferChangeApprovedAudit,
  OfferChangeChangesRequestedAudit,
  OfferChangeRejectedAudit,
  OfferChangeWithdrawnAudit,
  OfferChangeSupersededAudit,
  SellerReviewTrustedAudit,
  SellerReviewRestartedAudit,
  SellerReviewTrustRevokedAudit,
  OfferPostReviewApprovedAudit,
  OfferTakenDownAudit,
  CategoryOfferReviewChangedAudit,
  CategoryReviewStopChangedAudit,
  PhotoCutoutChangedAudit,
  PhotoStudioSettingsChangedAudit,
  PhotoStudioReprocessStartedAudit,
  DietReviewApprovedAudit,
  DietReviewRejectedAudit,
] as const;
