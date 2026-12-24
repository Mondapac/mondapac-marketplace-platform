import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';

/**
 * A variant exists on a product (catalog design 9.4; INV 3.5): a Simple product's single variant
 * at creation, or a Configurable product's variant when it is added to the working copy. Ids only.
 */
export const VariantAdded = defineEvent({
  type: 'catalog.variant-added.v1',
  aggregateType: 'product',
  payload: { productId: eventField.id(), variantId: eventField.id() },
});

/**
 * A variant was retired, once per variant, in the unit that retires it, and never followed by an
 * add of the same id (catalog design 2.3 M-1; Ali B2). Ids only.
 */
export const VariantRemoved = defineEvent({
  type: 'catalog.variant-removed.v1',
  aggregateType: 'product',
  payload: { productId: eventField.id(), variantId: eventField.id() },
});

/**
 * An Offer exists (catalog design 9.4; INV 3.5): created with a seller's own product or on a
 * PLATFORM product. Ids only.
 */
export const OfferCreated = defineEvent({
  type: 'catalog.offer-created.v1',
  aggregateType: 'offer',
  payload: { offerId: eventField.id(), productId: eventField.id(), sellerId: eventField.id() },
});

/** An Offer was deleted, terminally (catalog design 4.4; PRC CF2, INV 3.5). Ids only. */
export const OfferDeleted = defineEvent({
  type: 'catalog.offer-deleted.v1',
  aggregateType: 'offer',
  payload: { offerId: eventField.id(), productId: eventField.id(), sellerId: eventField.id() },
});

/** An Offer was published, at its submit or by a reviewer (catalog design 4.4). Ids only. */
export const OfferPublished = defineEvent({
  type: 'catalog.offer-published.v1',
  aggregateType: 'offer',
  payload: { offerId: eventField.id(), productId: eventField.id(), sellerId: eventField.id() },
});

/** The reasons a reviewer may give when an Offer needs changes (catalog design 4.4). */
export const OFFER_CHANGE_REASONS = [
  'content-unclear',
  'description-claim',
  'sku-or-condition',
  'handling-unclear',
  'other',
] as const;
export type OfferChangeReason = (typeof OFFER_CHANGE_REASONS)[number];

/** A reviewer asked the seller to change an Offer; the reason is a code, never text. */
export const OfferChangesRequested = defineEvent({
  type: 'catalog.offer-changes-requested.v1',
  aggregateType: 'offer',
  payload: {
    offerId: eventField.id(),
    productId: eventField.id(),
    sellerId: eventField.id(),
    reasonCode: eventField.enumOf(OFFER_CHANGE_REASONS),
  },
});

/**
 * An Offer moved to a PLATFORM product on a match (catalog design 9.4; PRC CF4, INV V-1). The
 * variant mapping is two lists of the same length read pairwise: `fromVariantIds[i]` becomes
 * `toVariantIds[i]` (the event field kinds hold no list of objects). Built only by
 * `buildOfferMovedMapping`, which enforces equal length, no duplicates and the
 * `maxVariantsPerProduct` cap. Ids only.
 */
export const OfferMoved = defineEvent({
  type: 'catalog.offer-moved.v1',
  aggregateType: 'offer',
  payload: {
    offerId: eventField.id(),
    fromProductId: eventField.id(),
    toProductId: eventField.id(),
    fromVariantIds: eventField.listOf(eventField.id()),
    toVariantIds: eventField.listOf(eventField.id()),
  },
});

/**
 * A platform category exists (catalog design 4.6, 9.3): created by the seed or by an admin.
 * Subscribers read the tree for the category, so the payload holds the id only.
 */
export const PlatformCategoryCreated = defineEvent({
  type: 'catalog.platform-category-created.v1',
  aggregateType: 'platform-category',
  payload: { categoryId: eventField.id() },
});

/**
 * A platform category was changed by the tree editor (categories C3a): details, order, hidden or
 * shown, or a new URL name. Subscribers (search, storefront) read the tree for the category, so
 * the payload holds the id only. One event per changed category, in the unit that changed it.
 */
export const PlatformCategoryChanged = defineEvent({
  type: 'catalog.platform-category-changed.v1',
  aggregateType: 'platform-category',
  payload: { categoryId: eventField.id() },
});

/**
 * A platform category moved under a new parent with its subtree (categories C4a; catalog design
 * 4.6). `checkedIds` are the ids certification's check cleared: the moved subtree and the old
 * ancestors that left its products' paths. Catalog's own handler passes them to certification's
 * backstop `platformCategoriesRetired` (C-4; review of #707).
 */
export const PlatformCategoryMoved = defineEvent({
  type: 'catalog.platform-category-moved.v1',
  aggregateType: 'platform-category',
  payload: { categoryId: eventField.id(), checkedIds: eventField.listOf(eventField.id()) },
});

/**
 * A platform category was merged into another (C4a): its id and slug now resolve to the target.
 * Catalog's own handler passes `checkedIds` (the source and its ancestors that are not the
 * target's) to certification's backstop `platformCategoriesRetired` (C-4).
 */
export const PlatformCategoryMerged = defineEvent({
  type: 'catalog.platform-category-merged.v1',
  aggregateType: 'platform-category',
  payload: {
    categoryId: eventField.id(),
    mergedIntoId: eventField.id(),
    checkedIds: eventField.listOf(eventField.id()),
  },
});

/**
 * A platform category was archived (C4a; terminal). Catalog's own handler passes `checkedIds`
 * (the category) to certification's backstop `platformCategoriesRetired` (C-4).
 */
export const PlatformCategoryArchived = defineEvent({
  type: 'catalog.platform-category-archived.v1',
  aggregateType: 'platform-category',
  payload: { categoryId: eventField.id(), checkedIds: eventField.listOf(eventField.id()) },
});

/**
 * A revision of a product was submitted (catalog design 4.2 row 1; 9.4). Written for every
 * submit, whether the revision then waits for review or is published at once. Ids and the scope.
 */
export const ProductRevisionSubmitted = defineEvent({
  type: 'catalog.product-revision-submitted.v1',
  aggregateType: 'product',
  payload: {
    productId: eventField.id(),
    revisionId: eventField.id(),
    scope: eventField.enumOf(['platform', 'seller'] as const),
  },
});

/**
 * The product types an event can name (catalog design 3.1, 9.4). The event vocabulary has no kind
 * for an open code, so the two types core registers are the closed list; a Vertical type that
 * publishes a revision needs this list (or a vocabulary kind) widened in a new event version.
 */
export const EVENT_PRODUCT_TYPE_CODES = ['simple', 'configurable'] as const;
export type EventProductTypeCode = (typeof EVENT_PRODUCT_TYPE_CODES)[number];

/**
 * A revision became the product's published one (catalog design 4.2 rows 1, 3, 4; AC 36 for a tax
 * override). `previousRevisionId` is absent for the first publication. `typeCode` is the type the
 * revision was frozen with, not the product row's (M-9: between Add sizes and the next publish the
 * row says Configurable while the published revision is still Simple). Ids, the scope and the type.
 */
export const ProductRevisionPublished = defineEvent({
  type: 'catalog.product-revision-published.v1',
  aggregateType: 'product',
  payload: {
    productId: eventField.id(),
    revisionId: eventField.id(),
    previousRevisionId: eventField.optional(eventField.id()),
    scope: eventField.enumOf(['platform', 'seller'] as const),
    typeCode: eventField.enumOf(EVENT_PRODUCT_TYPE_CODES),
  },
});

/**
 * A Simple product became Configurable by Add sizes (catalog design 4.2a, M-9; variants V9): the
 * only type change there is, once, never back. It fires before buyers see anything: they see the
 * change at `catalog.product-revision-published.v1`. `variantId` is the product's one variant,
 * which keeps its id, number, code, prices and stock; `publishedRevisionId` is absent for a
 * product never published. Ids, the scope and the type codes.
 */
export const ProductTypeChanged = defineEvent({
  type: 'catalog.product-type-changed.v1',
  aggregateType: 'product',
  payload: {
    productId: eventField.id(),
    scope: eventField.enumOf(['platform', 'seller'] as const),
    fromTypeCode: eventField.enumOf(['simple'] as const),
    toTypeCode: eventField.enumOf(['configurable'] as const),
    variantId: eventField.id(),
    publishedRevisionId: eventField.optional(eventField.id()),
  },
});

/**
 * The reasons a reviewer may give when a product revision goes back to its seller (catalog design
 * 4.2 row 5; product version review D2, john 2026-11-07): the Offer reasons plus four of the
 * product's own. A closed list; the seller panel holds the copy of each code.
 */
export const PRODUCT_CHANGE_REASONS = [
  'content-unclear',
  'description-claim',
  'sku-or-condition',
  'handling-unclear',
  'photos',
  'category',
  'tax-category',
  'duplicate',
  'other',
] as const;
export type ProductChangeReason = (typeof PRODUCT_CHANGE_REASONS)[number];

/**
 * A reviewer sent a pending product revision back to its seller (catalog design 4.2 row 5), with a
 * reason of the Offer list. Superseded by v2, which carries the product list: no new v1 is raised,
 * and the type stays registered so that a v1 still in an outbox is delivered.
 */
export const ProductRevisionChangesRequested = defineEvent({
  type: 'catalog.product-revision-changes-requested.v1',
  aggregateType: 'product',
  payload: {
    productId: eventField.id(),
    revisionId: eventField.id(),
    reasonCode: eventField.enumOf(OFFER_CHANGE_REASONS),
    scope: eventField.enumOf(['platform', 'seller'] as const),
  },
});

/**
 * A reviewer sent a pending product revision back to its seller (catalog design 4.2 row 5): v2 of
 * the event, whose reason is a code of {@link PRODUCT_CHANGE_REASONS}, never text. Ids and the scope.
 */
export const ProductRevisionChangesRequestedV2 = defineEvent({
  type: 'catalog.product-revision-changes-requested.v2',
  aggregateType: 'product',
  payload: {
    productId: eventField.id(),
    revisionId: eventField.id(),
    reasonCode: eventField.enumOf(PRODUCT_CHANGE_REASONS),
    scope: eventField.enumOf(['platform', 'seller'] as const),
  },
});

/**
 * A product's feature set changed with a revision (attributes plan A4, decision ت۱۰; CAT-10): a
 * submit whose primary category holds another feature set, or the return to the published one
 * when the pending revision was sent back. Ids and the scope only: a feature set code is an
 * open Market code, which the event vocabulary has no kind for, so a consumer reads the current
 * family through catalog.
 */
export const ProductFamilyChanged = defineEvent({
  type: 'catalog.product-family-changed.v1',
  aggregateType: 'product',
  payload: {
    productId: eventField.id(),
    revisionId: eventField.id(),
    scope: eventField.enumOf(['platform', 'seller'] as const),
  },
});

/** The basis of a tag in an event payload (catalog design 9.4), lower-case as event enums are. */
const TAG_BASIS_FIELD = eventField.optional(eventField.enumOf(['seller', 'manufacturer'] as const));

/**
 * The tag events of catalog design 9.4. The payload names the tag by its id, not its type code:
 * the event vocabulary has no kind for a Market's open code list (PP 5.3), so a consumer reads the
 * type through catalog. Ids and the basis only; no reason, no actor.
 */
const tagPayload = { offerId: eventField.id(), tagId: eventField.id(), basis: TAG_BASIS_FIELD };

/** A tag became `active` from a fresh allowed decision of a seller's add (design 5.3). */
export const OfferTagAdded = defineEvent({
  type: 'catalog.offer-tag-added.v1',
  aggregateType: 'offer',
  payload: tagPayload,
});

/** A seller removed an `active` tag (design 5.3). */
export const OfferTagRemoved = defineEvent({
  type: 'catalog.offer-tag-removed.v1',
  aggregateType: 'offer',
  payload: tagPayload,
});

/** A fresh decision did not allow a kept tag: it is `suspended` and the Offer off sale (5.3). */
export const OfferTagSuspended = defineEvent({
  type: 'catalog.offer-tag-suspended.v1',
  aggregateType: 'offer',
  payload: tagPayload,
});

/** A fresh allowed decision made a suspended tag `active` again (design 5.3). */
export const OfferTagRestored = defineEvent({
  type: 'catalog.offer-tag-restored.v1',
  aggregateType: 'offer',
  payload: tagPayload,
});

/** A fresh allowed decision kept a tag on another basis (ADR-0012 d6; design 5.3). */
export const OfferTagBasisSwitched = defineEvent({
  type: 'catalog.offer-tag-basis-switched.v1',
  aggregateType: 'offer',
  payload: tagPayload,
});

/**
 * A published Offer's handling changed, by the seller or through an approved held change (diet
 * and allergen plan, DA2 part 3): the seller's shop-level "may contain" applies only to Offers
 * handled on site, so search re-indexes the Offer. Ids only.
 */
export const OfferHandlingChanged = defineEvent({
  type: 'catalog.offer-handling-changed.v1',
  aggregateType: 'offer',
  payload: { offerId: eventField.id() },
});

/** A published Offer went off sale or back on sale through its stored causes (design 4.4). */
export const OfferListingChanged = defineEvent({
  type: 'catalog.offer-listing-changed.v1',
  aggregateType: 'offer',
  payload: { offerId: eventField.id(), listed: eventField.boolean() },
});

/**
 * A seller put one sell unit (Offer, Variant) on sale or off sale (variants V5, plan decision t4).
 * Reversible; the variant is not retired. Ids and a flag only.
 */
export const OfferSellUnitChanged = defineEvent({
  type: 'catalog.offer-sell-unit-changed.v1',
  aggregateType: 'offer-sell-unit',
  payload: { offerId: eventField.id(), variantId: eventField.id(), selling: eventField.boolean() },
});

/**
 * An admin paused a published product (catalog design 4.1a): the product and all its Offers are
 * off sale until it is resumed. Ids only.
 */
export const ProductPaused = defineEvent({
  type: 'catalog.product-paused.v1',
  aggregateType: 'product',
  payload: { productId: eventField.id() },
});

/** An admin resumed a paused product (catalog design 4.1a). Ids only. */
export const ProductResumed = defineEvent({
  type: 'catalog.product-resumed.v1',
  aggregateType: 'product',
  payload: { productId: eventField.id() },
});

/** A SELLER product was withdrawn, terminally (catalog design 4.1). Ids only. */
export const ProductWithdrawn = defineEvent({
  type: 'catalog.product-withdrawn.v1',
  aggregateType: 'product',
  payload: { productId: eventField.id() },
});

/** A PLATFORM product was retired, terminally (catalog design 4.1; CAT-48). Ids only. */
export const ProductRetired = defineEvent({
  type: 'catalog.product-retired.v1',
  aggregateType: 'product',
  payload: { productId: eventField.id() },
});

/** How an import run ended: every row it took was tried, or it stopped part way (design 14a). */
export const PLATFORM_IMPORT_OUTCOMES = ['completed', 'stopped'] as const;

/**
 * An admin platform import ended its turn for good: finished, or stopped part way (catalog design
 * 14a). Ids, an enum and counts only; the admin who started it is read from the job, not the event.
 * Consumed by notifications to tell the admins who may import.
 */
export const PlatformImportFinished = defineEvent({
  type: 'catalog.platform-import-finished.v1',
  aggregateType: 'platform-import',
  payload: {
    importId: eventField.id(),
    outcome: eventField.enumOf(PLATFORM_IMPORT_OUTCOMES),
    added: eventField.integer(),
    failed: eventField.integer(),
  },
});

/** How a seller import run ended (design 14c): every row it took was tried, or it stopped part way. */
export const SELLER_IMPORT_OUTCOMES = ['completed', 'stopped'] as const;

/**
 * A seller import ended its turn for good: finished, or stopped part way (catalog design 14c). Ids,
 * an enum and counts only. Consumed by notifications, which turns it into the seller's in-app
 * notice for the members who may see the seller's products.
 */
export const SellerImportFinished = defineEvent({
  type: 'catalog.seller-import-finished.v1',
  aggregateType: 'import-job',
  payload: {
    importId: eventField.id(),
    sellerId: eventField.id(),
    outcome: eventField.enumOf(SELLER_IMPORT_OUTCOMES),
    created: eventField.integer(),
    updated: eventField.integer(),
    failed: eventField.integer(),
  },
});

/** The reasons a reviewer may give when a photo is taken down (catalog design 10.5). */
export const IMAGE_TAKEDOWN_REASONS = [
  'certification-mark',
  'misleading',
  'rights',
  'unsafe-or-illegal',
  'other',
] as const;
export type ImageTakedownReason = (typeof IMAGE_TAKEDOWN_REASONS)[number];

/**
 * A reviewer took a product photo down (catalog design 10.5): its files are removed and it is no
 * longer served. The aggregate version is 2 (created, then taken down: the move is forward-only).
 * Ids and the reason code.
 */
export const ProductImageTakenDown = defineEvent({
  type: 'catalog.image-taken-down.v1',
  aggregateType: 'product-image',
  payload: {
    productId: eventField.id(),
    imageId: eventField.id(),
    reasonCode: eventField.enumOf(IMAGE_TAKEDOWN_REASONS),
  },
});

/** The statuses of a culture as an event enum (multi-culture; ADR-0047 decision 1). */
export const CULTURE_EVENT_STATUSES = ['draft', 'active', 'inactive'] as const;

/**
 * An admin changed a culture's status (multi-culture package 3a; ADR-0047 decision 8): which
 * Offers it can show changes, so search re-indexes. The aggregate version is the culture's version
 * after the edit. Ids and the new status only; a consumer reads the code through catalog.
 */
export const CultureStatusChanged = defineEvent({
  type: 'catalog.culture-status-changed.v1',
  aggregateType: 'culture',
  payload: { cultureId: eventField.id(), status: eventField.enumOf(CULTURE_EVENT_STATUSES) },
});

/**
 * An admin set or cleared a culture's row on a category (visible or hidden, the "required" or
 * "neutral" certification mark; ADR-0047 decisions 4, 5 and 8). The effective marks of the category
 * and everything under it may have changed, so search re-indexes that subtree. A mark row has no
 * version of its own: each event has an aggregate id of its own at version 1. Ids only.
 */
export const CultureCategoryMarkChanged = defineEvent({
  type: 'catalog.culture-category-mark-changed.v1',
  aggregateType: 'culture-category-mark',
  payload: { cultureId: eventField.id(), categoryId: eventField.id() },
});

/**
 * The approvals of a culture were checked against a required certification type the culture no
 * longer has, and `CultureEdit` could neither put the old type back nor take every approval back
 * at once (ADR-0048 security review M1-R1 and N1). `sellers` demotes the culture's approvals on
 * delivery and the delivery is retried until none is left. Its own aggregate id at version 1.
 */
export const CultureApprovalsInvalidated = defineEvent({
  type: 'catalog.culture-approvals-invalidated.v1',
  aggregateType: 'culture',
  payload: { cultureId: eventField.id() },
});

/**
 * Every event catalog publishes, declared with `defineEvent` and registered with the event
 * catalogue by `CatalogModule`. Each new type changes the catalogue snapshot
 * (`apps/api/test/contracts/event-catalogue.snapshot.json`).
 */
/**
 * Seller category proposals and shelves (categories C9a; catalog design 4.7, 11.4). Ids only. A
 * proposal's events are ordered by its version; a shelf's by its version. Consumers: catalog's own
 * mail later; the storefront for shelves.
 */
export const CategoryProposed = defineEvent({
  type: 'catalog.category-proposed.v1',
  aggregateType: 'category-proposal',
  payload: { proposalId: eventField.id(), sellerId: eventField.id() },
});

export const CategoryProposalApproved = defineEvent({
  type: 'catalog.category-proposal-approved.v1',
  aggregateType: 'category-proposal',
  payload: {
    proposalId: eventField.id(),
    sellerId: eventField.id(),
    sellerCategoryId: eventField.id(),
  },
});

export const CategoryProposalRejected = defineEvent({
  type: 'catalog.category-proposal-rejected.v1',
  aggregateType: 'category-proposal',
  payload: { proposalId: eventField.id(), sellerId: eventField.id() },
});

export const CategoryProposalCancelled = defineEvent({
  type: 'catalog.category-proposal-cancelled.v1',
  aggregateType: 'category-proposal',
  payload: {
    proposalId: eventField.id(),
    sellerId: eventField.id(),
    reasonCode: eventField.enumOf(['seller-cancelled', 'permission-revoked'] as const),
  },
});

/** A shelf became a platform category with the same id (created hidden, decision 5). */
export const SellerCategoryPromoted = defineEvent({
  type: 'catalog.seller-category-promoted.v1',
  aggregateType: 'seller-category',
  payload: { sellerCategoryId: eventField.id(), sellerId: eventField.id() },
});

/** A shelf was folded into a platform category; its Offers lost the shelf (CAT-53 corrected). */
export const SellerCategoryMerged = defineEvent({
  type: 'catalog.seller-category-merged.v1',
  aggregateType: 'seller-category',
  payload: {
    sellerCategoryId: eventField.id(),
    sellerId: eventField.id(),
    categoryId: eventField.id(),
  },
});

/** What became of a seller's brand proposal (brands v2 phase 4). */
export const BRAND_PROPOSAL_OUTCOMES = ['approved', 'turned-down', 'merged'] as const;
export type BrandProposalOutcome = (typeof BRAND_PROPOSAL_OUTCOMES)[number];

/**
 * An admin decided a seller's brand proposal (brands v2 phase 4): approved (the brand is active),
 * turned down (the draft was archived) or merged (the draft was joined with a brand already in the
 * list). Published only for a draft that a seller proposed; an admin's own draft has no one to
 * tell. The aggregate version is the brand's after the decision. Ids and the outcome only: the
 * seller panel notice and the result mail read the brand's name and the reason through catalog.
 */
export const BrandProposalDecided = defineEvent({
  type: 'catalog.brand-proposal-decided.v1',
  aggregateType: 'brand',
  payload: {
    brandId: eventField.id(),
    sellerId: eventField.id(),
    outcome: eventField.enumOf(BRAND_PROPOSAL_OUTCOMES),
  },
});

/**
 * A seller's brand proposal that had been decided waits for a decision again (brands upgrade PR
 * 2.3): an admin restored a turned-down proposal, or undid its merge after the seller was told. The
 * aggregate version is the brand's after the change. Ids only; notifications tells the seller.
 */
export const BrandProposalReopened = defineEvent({
  type: 'catalog.brand-proposal-reopened.v1',
  aggregateType: 'brand',
  payload: { brandId: eventField.id(), sellerId: eventField.id() },
});

const BRAND_MERGE_RUN_FIELDS = {
  mergeId: eventField.id(),
  sourceBrandId: eventField.id(),
  targetBrandId: eventField.id(),
};

/**
 * An admin merged a brand into another in this Market (brands upgrade PR 2.2): whoever keeps the
 * source's id follows it to the target. Published once per run, when the run is made (a repeat of
 * a merge this Market already ran only moves more products). The aggregate is the Market's run and
 * the version its first. Ids only. Merges made before runs were recorded published none.
 */
export const BrandMerged = defineEvent({
  type: 'catalog.brand-merged.v1',
  aggregateType: 'brand-merge-run',
  payload: BRAND_MERGE_RUN_FIELDS,
});

/**
 * An admin undid a merge in this Market (brands upgrade PR 2.2): what followed {@link BrandMerged}
 * goes back to the source, unless it was changed since. The same aggregate; the version is the
 * run's after the Undo. The source brand itself may still be archived: it returns with the last
 * Market that undoes the merge.
 */
export const BrandMergeUndone = defineEvent({
  type: 'catalog.brand-merge-undone.v1',
  aggregateType: 'brand-merge-run',
  payload: BRAND_MERGE_RUN_FIELDS,
});

/** The outcomes of a Diet review decision as an event enum (diet and allergen plan, DA2). */
export const DIET_REVIEW_OUTCOMES = ['approved', 'rejected'] as const;

/**
 * An admin approved or rejected a Diet review row (diet and allergen plan, DA2 part 3): whether the
 * product's permissive diet facts ("free from", the complete statement, diet labels) show may have
 * changed, so search re-indexes the product's Offers. The aggregate version is the row's version
 * after the decision. Ids and the outcome only: a consumer reads the facts through catalog.
 */
export const DietReviewDecided = defineEvent({
  type: 'catalog.diet-review-decided.v1',
  aggregateType: 'diet-review',
  payload: {
    dietReviewId: eventField.id(),
    productId: eventField.id(),
    outcome: eventField.enumOf(DIET_REVIEW_OUTCOMES),
  },
});

/**
 * The food facts of a seller's product were last verified a year ago (diet and allergen DA2 part
 * 4, plan 15b): the yearly "Still correct?" reminder, once per verification, from the daily
 * `catalog.send-food-facts-reminders` job. Notifications shows the seller an in-app notice. The
 * aggregate is the product's verification row (its id is the product's); ids only.
 */
export const FoodFactsConfirmationDue = defineEvent({
  type: 'catalog.food-facts-confirmation-due.v1',
  aggregateType: 'food-verification',
  payload: {
    productId: eventField.id(),
    sellerId: eventField.id(),
  },
});

/**
 * A buyer reported a mistake in a product's diet and allergen facts and the report opened a Diet
 * review row (diet and allergen plan, DA2 part 4): the product's permissive facts ("free from", the
 * complete statement, diet labels) hide until an admin decides, so search re-indexes the product's
 * Offers. Raised only when the report opened the row (a report joining an open row changes nothing
 * a buyer sees). The aggregate version is the new row's (1). Ids only: never the buyer or a reason.
 */
export const DietReviewReported = defineEvent({
  type: 'catalog.diet-review-reported.v1',
  aggregateType: 'diet-review',
  payload: {
    dietReviewId: eventField.id(),
    productId: eventField.id(),
  },
});

/**
 * What buyers can find a product by through a topic (a product tag) changed: a name or a synonym,
 * or the topic was archived or made active again. Not raised for a new topic (no product has it
 * yet) or a change of its group or intro. Subscribers (search) re-read the products that have it,
 * so the payload holds the id only.
 */
export const TopicChanged = defineEvent({
  type: 'catalog.topic-changed.v1',
  aggregateType: 'topic',
  payload: { topicId: eventField.id() },
});

export const CATALOG_EVENTS: readonly EventDefinition[] = [
  VariantAdded,
  VariantRemoved,
  OfferCreated,
  OfferDeleted,
  OfferPublished,
  OfferChangesRequested,
  OfferMoved,
  PlatformCategoryCreated,
  PlatformCategoryChanged,
  PlatformCategoryMoved,
  PlatformCategoryMerged,
  PlatformCategoryArchived,
  ProductRevisionSubmitted,
  ProductRevisionPublished,
  ProductRevisionChangesRequested,
  ProductRevisionChangesRequestedV2,
  ProductFamilyChanged,
  ProductTypeChanged,
  ProductImageTakenDown,
  OfferTagAdded,
  OfferTagRemoved,
  OfferTagSuspended,
  OfferTagRestored,
  OfferTagBasisSwitched,
  OfferListingChanged,
  OfferHandlingChanged,
  OfferSellUnitChanged,
  ProductPaused,
  ProductResumed,
  ProductWithdrawn,
  ProductRetired,
  PlatformImportFinished,
  SellerImportFinished,
  CategoryProposed,
  CategoryProposalApproved,
  CategoryProposalRejected,
  CategoryProposalCancelled,
  SellerCategoryPromoted,
  SellerCategoryMerged,
  CultureStatusChanged,
  CultureCategoryMarkChanged,
  CultureApprovalsInvalidated,
  BrandProposalDecided,
  BrandProposalReopened,
  BrandMerged,
  BrandMergeUndone,
  DietReviewDecided,
  FoodFactsConfirmationDue,
  DietReviewReported,
  TopicChanged,
];
