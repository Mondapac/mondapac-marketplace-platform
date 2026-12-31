import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of catalog (catalog design 8.1; platform-foundations 6.1). A key is
// declared with the first use case that names it, together with identity's seed of the default
// roles that receive it (a platform `view` key declared early breaks identity's pinned seed, see
// pricing/contracts/permissions.ts). Slice 6 declares the key of the platform-product writes.

/** Create, edit, submit and revert PLATFORM products (CAT-41). Not protected. */
export const CATALOG_PLATFORM_PRODUCT_EDIT = definePermission('catalog', {
  key: 'catalog.platform-product.edit',
  scope: 'platform',
  protected: false,
});

/**
 * Create and edit the seller's own products and Offers (OFR-01 to OFR-03). Seller scope: the Seller
 * Owner holds every seller key by definition; the default roles that receive it are identity's seed.
 */
export const CATALOG_OWN_PRODUCT_EDIT = definePermission('catalog', {
  key: 'catalog.own-product.edit',
  scope: 'seller',
  protected: false,
});

/**
 * Read the seller's own products, Offers and revisions (catalog design 8.1). Seller scope: the
 * Seller Owner holds every seller key; the default roles that receive it are identity's seed.
 */
export const CATALOG_OWN_PRODUCT_VIEW = definePermission('catalog', {
  key: 'catalog.own-product.view',
  scope: 'seller',
  protected: false,
  readableWhenActingAs: true,
});

/**
 * Upload, confirm and manage a seller import file (catalog design 14c, OFR-10 to OFR-12). Seller scope;
 * **not protected**: it adds no power over what a row may contain, only volume, and every row still
 * needs `catalog.own-product.edit` at the gate of each use case it calls. The volume is bounded
 * (5,000 rows a file, 20 checks an hour, 5 starts and 10,000 rows a day, one running import per
 * seller) and the result is drafts only. The Seller Owner holds every seller key by definition;
 * the Store Manager receives it by identity's seed.
 */
export const CATALOG_OWN_IMPORT_RUN = definePermission('catalog', {
  key: 'catalog.own-import.run',
  scope: 'seller',
  protected: false,
});

/**
 * Read the marketplace review queue and the Offers waiting in it (catalog design 8.1, 8.2). Platform
 * scope; unprotected, so Catalogue Moderator and Viewer receive it by identity's seed.
 */
export const CATALOG_PRODUCT_VIEW = definePermission('catalog', {
  key: 'catalog.product.view',
  scope: 'platform',
  protected: false,
});

/**
 * Approve an Offer's first publication or ask the seller for changes (catalog design 4.4, 8.1).
 * Platform scope; unprotected, so Catalogue Moderator receives it by identity's seed.
 */
export const CATALOG_PRODUCT_APPROVE = definePermission('catalog', {
  key: 'catalog.product.approve',
  scope: 'platform',
  protected: false,
});

/**
 * Pause and resume a published product (catalog design 4.1a, 8.1): the reversible admin hold that
 * takes the product and all its Offers off sale. Platform scope; unprotected, so Catalogue
 * Moderator receives it by identity's seed, next to `catalog.product.delete`.
 */
export const CATALOG_PRODUCT_PAUSE = definePermission('catalog', {
  key: 'catalog.product.pause',
  scope: 'platform',
  protected: false,
});

/**
 * Withdraw a SELLER product as admin (catalog design 4.1, 8.1: "Delete" on the Products page).
 * Terminal. Platform scope; unprotected, so Catalogue Moderator receives it by identity's seed.
 */
export const CATALOG_PRODUCT_DELETE = definePermission('catalog', {
  key: 'catalog.product.delete',
  scope: 'platform',
  protected: false,
});

/**
 * Retire a PLATFORM product (catalog design 4.1, CAT-48): terminal, so protected; the Platform
 * Administrator grants it in a custom role and no default role lists it.
 */
export const CATALOG_PLATFORM_PRODUCT_RETIRE = definePermission('catalog', {
  key: 'catalog.platform-product.retire',
  scope: 'platform',
  protected: true,
});

/**
 * Import PLATFORM products from a file (catalog design 14a, 8.1; Catalogue > Products > Import).
 * Platform scope; **unprotected**: every row still goes through the use cases that need
 * `catalog.platform-product.edit`, which the Catalogue Moderator already holds, so this key adds no
 * power over what a row may contain, only the volume; the volume is bounded (5,000 rows, one running
 * import per admin, 10 starts a day) and the default start is Inactive, which the admin can undo in
 * bulk with the pause. The terminal step (retire) stays protected. Catalogue Moderator receives it
 * by identity's seed.
 */
export const CATALOG_PLATFORM_IMPORT_RUN = definePermission('catalog', {
  key: 'catalog.platform-import.run',
  scope: 'platform',
  protected: false,
});

/**
 * Share a saved filter with every admin of the Market (catalog design 9.2d): "Everyone" in the
 * Save filter dialog, and the edit and delete of a filter somebody else shared. Without it an
 * admin who can see the list still saves and manages filters for themselves only. Platform scope;
 * unprotected, so Catalogue Moderator receives it by identity's seed (the Platform Administrator
 * holds every key).
 */
export const CATALOG_SAVED_FILTER_SHARE = definePermission('catalog', {
  key: 'catalog.saved-filter.share',
  scope: 'platform',
  protected: false,
});

/**
 * Share a saved filter of the seller Products list with everyone in the store (catalog design 9.2e):
 * "Everyone" in the seller's Save filter dialog, and the rename and delete of a filter somebody
 * else in the store shared. Without it a member who can see the list still saves and manages
 * filters for themselves only. Seller scope, unprotected; the Seller Owner holds every seller key by
 * definition and no default role lists it (the owner puts it in a role of their own). No existing
 * seller key fits: `sellers.store-settings.edit` is the minimum-order setting and the team keys are
 * protected.
 */
export const CATALOG_OWN_SAVED_FILTER_SHARE = definePermission('catalog', {
  key: 'catalog.own-saved-filter.share',
  scope: 'seller',
  protected: false,
});

/**
 * Read brands, the brand merge queue and seller brand proposals (catalog brand package). Platform
 * scope; unprotected, so Viewer receives it by identity's seed.
 */
export const CATALOG_BRAND_READ = definePermission('catalog', {
  key: 'catalog.brand.read',
  scope: 'platform',
  protected: false,
});

/**
 * Create, edit, archive and approve brands, merge brands and decide the merge queue (catalog brand
 * package). Platform scope; unprotected, so a custom role may grant it; no default role lists it
 * yet: the Platform Administrator holds every key. Brands are public content, but the keys are not
 * `protected` (R11) because a brand edit moves no money, certification or access.
 */
export const CATALOG_BRAND_EDIT = definePermission('catalog', {
  key: 'catalog.brand.edit',
  scope: 'platform',
  protected: false,
});

/**
 * Read business activities (catalog business-activity package; ADR-0040). Platform scope;
 * unprotected, so a custom role may grant it; no default role lists it yet: the Platform
 * Administrator holds every key.
 */
export const CATALOG_BUSINESS_ACTIVITY_READ = definePermission('catalog', {
  key: 'catalog.business-activity.read',
  scope: 'platform',
  protected: false,
});

/**
 * Create and edit business activities, their names and the category branches they reach. Platform
 * scope; unprotected: a definition moves no money and no certification, and the scope it gives a
 * seller is enforced by a later package that is itself access-checked.
 */
export const CATALOG_BUSINESS_ACTIVITY_EDIT = definePermission('catalog', {
  key: 'catalog.business-activity.edit',
  scope: 'platform',
  protected: false,
});

/**
 * Read the topic list (product tags package T1): the curated tags of the Market with their names,
 * synonyms and intro. Platform scope; unprotected, so a custom role may grant it; no default role
 * lists it yet: the Platform Administrator holds every key.
 */
export const CATALOG_TOPIC_READ = definePermission('catalog', {
  key: 'catalog.topic.read',
  scope: 'platform',
  protected: false,
});

/**
 * Create and edit topics, their names, synonyms and intro, and archive or restore them (package
 * T1). Platform scope; unprotected: a topic moves no money, no access and no certification (a
 * name or synonym that asserts one is refused by the claim-term matcher).
 */
export const CATALOG_TOPIC_MANAGE = definePermission('catalog', {
  key: 'catalog.topic.manage',
  scope: 'platform',
  protected: false,
});

/**
 * Review the tags sellers suggest (product tags package T5): read the open queue and approve, map
 * or reject a suggestion. Platform scope; unprotected. Approving also creates a topic, so it needs
 * `catalog.topic.manage` as well (no escalation through this key); no default role lists either
 * key yet: the Platform Administrator holds every key.
 */
export const CATALOG_TOPIC_SUGGESTION_REVIEW = definePermission('catalog', {
  key: 'catalog.topic-suggestion.review',
  scope: 'platform',
  protected: false,
});

/**
 * Read the platform category tree, its details, counts, history and the impact of a change
 * (categories package C1; plan section 11). Platform scope; unprotected, so Catalogue Moderator,
 * Operations Support and Viewer receive it by identity's seed. No step-up.
 */
export const CATALOG_CATEGORY_TREE_VIEW = definePermission('catalog', {
  key: 'catalog.category-tree.view',
  scope: 'platform',
  protected: false,
});

/**
 * Add, edit, reorder, hide and show categories and change a URL name (plan section 11). Declared
 * with C1 so the page can say what the caller may do; its use cases arrive with C3. Platform scope;
 * unprotected, so Catalogue Moderator receives it by identity's seed.
 */
export const CATALOG_CATEGORY_TREE_EDIT = definePermission('catalog', {
  key: 'catalog.category-tree.edit',
  scope: 'platform',
  protected: false,
});

/**
 * Move, merge and archive categories and move products in bulk (plan section 11). A mistake here
 * can take sellers' certification badges off for a while, so the key is protected: the Platform
 * Administrator grants it in a custom role and no default role lists it. Declared with C1; its
 * use cases arrive with C4.
 */
export const CATALOG_CATEGORY_TREE_RESTRUCTURE = definePermission('catalog', {
  key: 'catalog.category-tree.restructure',
  scope: 'platform',
  protected: true,
});

/**
 * Import and export the category tree from a file (plan section 11). Protected: an import is a
 * bulk write. Declared with C1; its use cases arrive with C7. No default role lists it.
 */
export const CATALOG_CATEGORY_TREE_IMPORT = definePermission('catalog', {
  key: 'catalog.category-tree.import',
  scope: 'platform',
  protected: true,
});

/**
 * Set the tax rule of a category, and confirm a category move that changes inherited tax
 * (ADR-0073 decisions 8 and 10.1; tax section PR 1.3). Protected: the rule decides the tax a new
 * product starts with. No default role lists it; every use needs a reason and a two-step code.
 * Reading the rule needs `catalog.category-tree.view` only.
 */
export const CATALOG_CATEGORY_TAX_MANAGE = definePermission('catalog', {
  key: 'catalog.category-tax.manage',
  scope: 'platform',
  protected: true,
});

/**
 * Correct the tax category of sellers' products, which publishes a version in the admin's name
 * (catalog design 4.3; ADR-0073 decision 10.1). No default role lists it; every use needs a reason
 * and a two-step code.
 */
export const CATALOG_TAX_CATEGORY_OVERRIDE = definePermission('catalog', {
  key: 'catalog.tax-category.override',
  scope: 'platform',
  protected: true,
});

/**
 * Read attributes, feature sets (attribute families), their product counts, where each attribute
 * is used and its revision history (attributes plan 14, package A1). Platform scope; unprotected,
 * so Catalogue Moderator, Operations and Viewer receive it by identity's seed.
 */
export const CATALOG_ATTRIBUTE_VIEW = definePermission('catalog', {
  key: 'catalog.attribute.view',
  scope: 'platform',
  protected: false,
});

/**
 * Add, edit and publish attributes and their values, edit feature sets and turn `material` on
 * (catalog design 8.1; attributes plan 14). Platform scope; **protected**: an attribute names what
 * a seller must declare and which changes recheck certificates, so no default role lists it and
 * the Platform Administrator grants it in a custom role. Package A1 declares it so the read-only
 * screen can tell a viewer from an editor; its use cases arrive with package A2.
 */
export const CATALOG_ATTRIBUTE_EDIT = definePermission('catalog', {
  key: 'catalog.attribute.edit',
  scope: 'platform',
  protected: true,
});

/**
 * Merge values, merge, convert or archive an attribute, each after its impact dialog (attributes
 * plan 14, package A8). Platform scope; **protected**, like `catalog.attribute.edit`: these
 * changes reach every product that uses the attribute, so no default role lists it and the
 * Platform Administrator grants it in a custom role. Archiving a `material` attribute also needs
 * a second administrator who holds this key.
 */
export const CATALOG_ATTRIBUTE_RESTRUCTURE = definePermission('catalog', {
  key: 'catalog.attribute.restructure',
  scope: 'platform',
  protected: true,
});

/**
 * Import attributes and their values from a file (attributes plan 14, package A9). Platform scope;
 * **protected**: an import is a bulk write of what sellers must declare. Every row still goes
 * through the editor use cases, so running an import also needs `catalog.attribute.edit`
 * (protected); this key alone does not let a role change an attribute. No default role lists it;
 * the Platform Administrator grants it in a custom role. Exporting needs only
 * `catalog.attribute.view`.
 */
export const CATALOG_ATTRIBUTE_IMPORT = definePermission('catalog', {
  key: 'catalog.attribute.import',
  scope: 'platform',
  protected: true,
});

/**
 * Approve, map or reject a seller's suggestion of a new value for a select attribute (attributes
 * plan 14, package A5). Platform scope; unprotected, so Catalogue Moderator receives it by
 * identity's seed. It does not need `catalog.attribute.edit` (protected): approving adds exactly
 * one value to a published attribute that is not `material`, and the use case refuses any other
 * change. A brand proposal is decided with `catalog.brand.edit`, as before.
 */
export const CATALOG_ATTRIBUTE_SUGGESTION_DECIDE = definePermission('catalog', {
  key: 'catalog.attribute-suggestion.decide',
  scope: 'platform',
  protected: false,
});

/**
 * Read the Catalogue > Variants page (variants V6; plan section 9, decision tn1): the variant types
 * with their buyer display settings, every variant of the Market with its issues, and the export.
 * Platform scope; unprotected, so Catalogue Moderator, Operations Support and Viewer receive it by
 * identity's seed (the products-only pattern of `catalog.attribute.view`). No step-up.
 */
export const CATALOG_VARIANT_VIEW = definePermission('catalog', {
  key: 'catalog.variant.view',
  scope: 'platform',
  protected: false,
});

/**
 * Propose a shelf under a platform category, and cancel a waiting proposal (categories C9a; CAT-51;
 * catalog design 6.1). Seller scope, not protected; the command also asks `sellers`
 * `mayProposeCategories` (SEL-26), so the key alone is not enough. Default role mapping (Store
 * Manager) is `identity`'s seed; the Seller Owner holds every seller key.
 */
export const CATALOG_OWN_CATEGORY_PROPOSE = definePermission('catalog', {
  key: 'catalog.own-category.propose',
  scope: 'seller',
  protected: false,
});

/**
 * Approve or reject seller category proposals (categories C9a; CAT-52; catalog design 6.1).
 * Platform scope, not protected; always required, whatever CAT-36 says. Default role mapping
 * (Catalogue Moderator) is `identity`'s seed.
 */
export const CATALOG_CATEGORY_PROPOSAL_DECIDE = definePermission('catalog', {
  key: 'catalog.category-proposal.decide',
  scope: 'platform',
  protected: false,
});

/**
 * Change how buyers choose a variant type (variants V6): the display style, the option order, the
 * swatch colours and the help sellers see above the variant grid. Platform scope; **protected**,
 * and the use case also needs `catalog.attribute.edit` (protected): a variant type is an attribute,
 * so a role that cannot edit attributes cannot change how one is shown. No default role lists it;
 * the Platform Administrator grants it in a custom role.
 */
export const CATALOG_VARIANT_TYPE_EDIT = definePermission('catalog', {
  key: 'catalog.variant-type.edit',
  scope: 'platform',
  protected: true,
});

/**
 * Decide a seller's request for a new variant (size) on a PLATFORM product (variants V7; plan
 * section 9, decision tn14): approve it, map it to a variant the product already has, or decline
 * it with a reason, and read the queue of waiting requests. Platform scope; unprotected, so
 * Catalogue Moderator receives it by identity's seed. Approving also adds a variant to the
 * product's draft, so that use case needs `catalog.platform-product.edit` as well; the draft then
 * goes through the normal submit and review.
 */
export const CATALOG_VARIANT_REQUEST_REVIEW = definePermission('catalog', {
  key: 'catalog.variant-request.review',
  scope: 'platform',
  protected: false,
});

/**
 * Read cultures and their category marks (multi-culture package 1; ADR-0047 decision 12). Platform
 * scope; unprotected, so a custom role may grant it; no default role lists it yet: the Platform
 * Administrator holds every key.
 */
export const CATALOG_CULTURE_READ = definePermission('catalog', {
  key: 'catalog.culture.read',
  scope: 'platform',
  protected: false,
});

/**
 * Create and edit cultures, their names, the required certification type and the "certification
 * required" or "neutral" marks on categories. Platform scope; **protected** (ADR-0047 decision 12):
 * the type and the marks decide whether uncertified Offers are shown in a certified culture. No
 * default role lists it; the Platform Administrator grants it in a custom role.
 */
export const CATALOG_CULTURE_EDIT = definePermission('catalog', {
  key: 'catalog.culture.edit',
  scope: 'platform',
  protected: true,
});

/**
 * Promote a seller shelf into the platform tree, or merge it into a platform category (categories
 * C9a; CAT-53; catalog design 6.1). Platform scope and protected: only the Platform Administrator.
 */
export const CATALOG_SELLER_CATEGORY_PROMOTE_MERGE = definePermission('catalog', {
  key: 'catalog.seller-category.promote-merge',
  scope: 'platform',
  protected: true,
});

/**
 * Mark a platform category "always review" (R7) or clear it (risk-based Offer approval slice 4;
 * ADR-0051 decision 4): Offers of products in it, or in a sub-category, wait for an admin at their
 * first publication and on watched edits. Platform scope and protected: clearing it lowers review
 * for many Offers. Every change needs a fresh two-step code of the admin
 * (`catalog.category-review.change`) and a reason. No default role lists it.
 */
export const CATALOG_CATEGORY_REVIEW_MANAGE = definePermission('catalog', {
  key: 'catalog.category-review.manage',
  scope: 'platform',
  protected: true,
});

/**
 * Switch a platform category's Offer review stop (R0 for the category and its sub-categories,
 * slice 4): first publications and watched edits wait for an admin in every mode. Platform scope
 * and protected; every change needs a fresh two-step code (`catalog.offer-review-stop.change`)
 * and a reason. No default role lists it.
 */
export const CATALOG_OFFER_REVIEW_STOP_MANAGE = definePermission('catalog', {
  key: 'catalog.offer-review-stop.manage',
  scope: 'platform',
  protected: true,
});

/**
 * Switch the Market's photo cutout engine on or off and set its daily cap (photo studio phase
 * 2c-1; admin Settings > Photo studio > Cutout engine). Platform scope and **protected**: the
 * `local-cpu` engine slows the worker's machine (about 30 s and up to about 14 GB a photo).
 * Switching it on, or changing the cap, needs a fresh two-step code (`catalog.photo-cutout.change`);
 * switching it off alone does not, so it can be done at once. No default role lists it.
 */
export const CATALOG_PHOTO_CUTOUT_MANAGE = definePermission('catalog', {
  key: 'catalog.photo-cutout.manage',
  scope: 'platform',
  protected: true,
});

export const CATALOG_PERMISSIONS = declarePermissions('catalog', [
  CATALOG_OWN_CATEGORY_PROPOSE,
  CATALOG_CATEGORY_PROPOSAL_DECIDE,
  CATALOG_SELLER_CATEGORY_PROMOTE_MERGE,
  CATALOG_OWN_PRODUCT_VIEW,
  CATALOG_PLATFORM_PRODUCT_EDIT,
  CATALOG_OWN_PRODUCT_EDIT,
  CATALOG_OWN_IMPORT_RUN,
  CATALOG_PRODUCT_VIEW,
  CATALOG_PRODUCT_APPROVE,
  CATALOG_CATEGORY_REVIEW_MANAGE,
  CATALOG_OFFER_REVIEW_STOP_MANAGE,
  CATALOG_PHOTO_CUTOUT_MANAGE,
  CATALOG_PRODUCT_PAUSE,
  CATALOG_PRODUCT_DELETE,
  CATALOG_PLATFORM_PRODUCT_RETIRE,
  CATALOG_PLATFORM_IMPORT_RUN,
  CATALOG_SAVED_FILTER_SHARE,
  CATALOG_OWN_SAVED_FILTER_SHARE,
  CATALOG_BRAND_READ,
  CATALOG_BRAND_EDIT,
  CATALOG_BUSINESS_ACTIVITY_READ,
  CATALOG_BUSINESS_ACTIVITY_EDIT,
  CATALOG_TOPIC_READ,
  CATALOG_TOPIC_MANAGE,
  CATALOG_TOPIC_SUGGESTION_REVIEW,
  CATALOG_ATTRIBUTE_VIEW,
  CATALOG_ATTRIBUTE_EDIT,
  CATALOG_ATTRIBUTE_RESTRUCTURE,
  CATALOG_ATTRIBUTE_IMPORT,
  CATALOG_ATTRIBUTE_SUGGESTION_DECIDE,
  CATALOG_CATEGORY_TREE_VIEW,
  CATALOG_CATEGORY_TREE_EDIT,
  CATALOG_CATEGORY_TREE_RESTRUCTURE,
  CATALOG_CATEGORY_TREE_IMPORT,
  CATALOG_CATEGORY_TAX_MANAGE,
  CATALOG_TAX_CATEGORY_OVERRIDE,
  CATALOG_VARIANT_VIEW,
  CATALOG_VARIANT_TYPE_EDIT,
  CATALOG_VARIANT_REQUEST_REVIEW,
  CATALOG_CULTURE_READ,
  CATALOG_CULTURE_EDIT,
]);
