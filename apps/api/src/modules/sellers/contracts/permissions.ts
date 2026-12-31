import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of sellers (sellers design 6.1; platform-foundations 6.1). Keys join
// slice by slice, each with the first use case that names it.

/**
 * Complete details, submit and submit again; request a change of business identity (design 6.1).
 * Seller scope, protected: no custom role can hold it while protected seller keys are not
 * grantable (R11 narrowing, Ali ID 8.5), so only the Seller Owner system role, which holds every
 * key of its scope, has it. No default role lists it.
 */
export const SELLERS_BUSINESS_IDENTITY_EDIT = definePermission('sellers', {
  key: 'sellers.business-identity.edit',
  scope: 'seller',
  protected: true,
});

/**
 * Record review checks, run a re-lookup, record a manual register check (design 6.1); slice 4a
 * uses it to read the register state of a file. Platform scope, not protected; the default role
 * mapping (Onboarding and Compliance) is `identity`'s seed and is not changed here.
 */
export const SELLERS_SELLER_FILE_REVIEW = definePermission('sellers', {
  key: 'sellers.seller-file.review',
  scope: 'platform',
  protected: false,
});

/**
 * The seller list and the seller page with clear fields only (design 6.1; Hassan M4): store name,
 * slug, status, area code, time zone, kind of the pending submission and dates. No decryption.
 * Platform scope, not protected. The default role mapping is `identity`'s seed: the Viewer role
 * holds it since seed version 2 (slice 6) and the Platform Administrator system role holds every
 * key; Onboarding and Compliance, Catalogue Moderator, Operations and Support and Finance get it
 * since their seed versions 3, 3, 2 and 2 (identity). The per-row `status` of the
 * list also needs `identity.seller-access.view`.
 */
export const SELLERS_SELLER_VIEW = definePermission('sellers', {
  key: 'sellers.seller.view',
  scope: 'platform',
  protected: false,
});

/**
 * Every read that decrypts business data: the review page (`review.read`), the seller page's
 * details and `reviewerBusinessDetails` (design 6.1; Hassan M4). Each such read is audited in the
 * same unit as `sellers.business-details.viewed`. Platform scope, not protected. The gate of a
 * use case has no "any of", so the approve keys do not imply it in code: the default role mapping
 * (`identity`'s seed) puts it beside `identity.seller-access.approve`, and a seed contract test
 * checks that every default role holding one holds the other.
 */
export const SELLERS_BUSINESS_DETAILS_VIEW = definePermission('sellers', {
  key: 'sellers.business-details.view',
  scope: 'platform',
  protected: false,
});

/**
 * Read and set the store settings that are not business identity: today the optional minimum
 * order (design 6.1, 18 decision 5; slice 20). Seller scope, not protected (default Store
 * Manager; the Seller Owner holds every seller key). It blocks checkout for that seller, so it
 * has its own key (least privilege). Approved sellers only. This build reads the settings under
 * the same key; the profile texts and images have their own pair, `sellers.store-profile.view`
 * and `.edit` (slice 12 part 2).
 */
export const SELLERS_STORE_SETTINGS_EDIT = definePermission('sellers', {
  key: 'sellers.store-settings.edit',
  scope: 'seller',
  protected: false,
});

/**
 * Read the public store profile: the About text, the logo and the banner (design 6.1, 6.2
 * `my-store-profile.read`; slice 12 part 2). Seller scope, not protected; the Seller Owner holds
 * every seller key. Approved sellers only. The default role mapping (Store Manager, Customer
 * Service) is `identity`'s seed.
 */
export const SELLERS_STORE_PROFILE_VIEW = definePermission('sellers', {
  key: 'sellers.store-profile.view',
  scope: 'seller',
  protected: false,
  readableWhenActingAs: true,
});

/**
 * Save the About text and set, replace or remove the logo and the banner (design 6.1, 6.2
 * `my-store-profile.save`; slice 12 part 2). Seller scope, not protected; every save is public at
 * once (design 3.7), so the key is separate from the read. Approved sellers only.
 */
export const SELLERS_STORE_PROFILE_EDIT = definePermission('sellers', {
  key: 'sellers.store-profile.edit',
  scope: 'seller',
  protected: false,
});

/**
 * Switch a seller's blog access on or off (blog package 1; owner decision Q1). Platform scope and
 * protected: only the Platform Administrator system role holds it by definition, and no custom
 * role can. Turning the switch off may also take the seller's live posts off the site.
 */
export const SELLERS_BLOG_ACCESS_EDIT = definePermission('sellers', {
  key: 'sellers.blog-access.edit',
  scope: 'platform',
  protected: true,
});

/**
 * Edit the display names of service areas (ADR-0041). Platform scope; unprotected: a name is
 * display text, moves no money, certification or access, and the area itself (code, postcodes,
 * flags) is configuration this key cannot change. No default role lists it yet: the Platform
 * Administrator holds every key. Reading the page needs `sellers.seller.view`.
 */
export const SELLERS_SERVICE_AREA_EDIT = definePermission('sellers', {
  key: 'sellers.service-area.edit',
  scope: 'platform',
  protected: false,
});

/**
 * Manage the Market's service areas (ADR-0060 decision 4): switch seller sign-up and delivery of
 * an area on or off (phase 2); later also create an area, edit its postcodes and region, and choose
 * its fleets. Platform scope and protected: only the Platform Administrator holds it unless a
 * senior custom role is given it; every change also asks the admin for a fresh two-step code
 * (`sellers.service-area.switch`). `sellers.service-area.edit` stays for names only.
 */
export const SELLERS_SERVICE_AREA_MANAGE = definePermission('sellers', {
  key: 'sellers.service-area.manage',
  scope: 'platform',
  protected: true,
});

/**
 * Read the business activities a seller carries and who last changed them and why (ADR-0040
 * decision 4). Platform scope, not protected. The Viewer role lists it (seed version 27).
 */
export const SELLERS_BUSINESS_ACTIVITY_VIEW = definePermission('sellers', {
  key: 'sellers.business-activity.view',
  scope: 'platform',
  protected: false,
});

/**
 * Ask for a seller's health to be measured again now (seller health; owner decision 5 Nov 2026).
 * The request only queues a recount of numbers the nightly run also computes; nothing happens to
 * the seller (R2). Platform scope; unprotected: it moves no money, certification or access. The
 * default role mapping is `identity`'s seed (Onboarding and Compliance since its version 8) and
 * the Platform Administrator holds every key. Reading the card needs `sellers.seller.view`.
 */
export const SELLERS_SELLER_HEALTH_RECALCULATE = definePermission('sellers', {
  key: 'sellers.seller-health.recalculate',
  scope: 'platform',
  protected: false,
});

/**
 * Replace the business activities a seller carries, with a reason (ADR-0040 decision 4). Platform
 * scope and protected: the assignment decides what a seller may sell once the offer rule reads it,
 * so only the Platform Administrator system role holds it and no custom role can. The PUT route also
 * asks for a fresh two-step code (`sellers.business-activity.change`). One exception: approving an
 * application (`identity.seller-access.approve`) assigns the set the seller itself asked for, when
 * it carries none.
 */
export const SELLERS_BUSINESS_ACTIVITY_MANAGE = definePermission('sellers', {
  key: 'sellers.business-activity.manage',
  scope: 'platform',
  protected: true,
});

/**
 * Change a seller's admin settings that are not business identity (sellers design 6.1, 6.2
 * `seller-settings.change-category-proposals`; SEL-26): today whether the seller may propose
 * categories. Platform scope, not protected; audited in the same unit. The default role mapping
 * (Onboarding and Compliance, Catalogue Moderator) is `identity`'s seed and joins there in its own
 * PR; the Platform Administrator system role holds every key.
 */
export const SELLERS_SELLER_SETTINGS_EDIT = definePermission('sellers', {
  key: 'sellers.seller-settings.edit',
  scope: 'platform',
  protected: false,
});

/**
 * Share a saved filter of an admin sellers list (Sellers, Needs a look) with every admin of the
 * Market, and manage one somebody else shared (the same idea as `ordering.saved-filter.share`).
 * Unprotected. No default role lists it yet: the Platform Administrator grants it to the roles
 * that should (which also need `sellers.seller.view`).
 */
export const SELLERS_SAVED_FILTER_SHARE = definePermission('sellers', {
  key: 'sellers.saved-filter.share',
  scope: 'platform',
  protected: false,
});

/**
 * Switch a seller's Trusted-from-start flag (SEL-25; risk-based Offer approval slice 4, ADR-0051
 * decision 4): the seller skips probation and its first publications stop waiting for an admin
 * by default. Platform scope and protected: only the Platform Administrator holds it unless a
 * senior custom role is given it; every change also needs a fresh two-step code of the admin
 * (`sellers.offer-review-trust.change`) and a reason.
 */
export const SELLERS_OFFER_REVIEW_TRUST_MANAGE = definePermission('sellers', {
  key: 'sellers.offer-review-trust.manage',
  scope: 'platform',
  protected: true,
});

/**
 * Switch a seller's full-review flag (R6, slice 4): every first publication of the seller waits
 * for an admin. Platform scope, not protected (turning it on only adds review). No default role
 * lists it yet: the Platform Administrator grants it to the roles that should.
 */
export const SELLERS_OFFER_REVIEW_FULL_MANAGE = definePermission('sellers', {
  key: 'sellers.offer-review-full.manage',
  scope: 'platform',
  protected: false,
});

/**
 * Switch a seller's Offer review stop (R0 for one seller, slice 4): its first publications and
 * watched edits wait for an admin in every mode. Platform scope and protected; every change also
 * needs a fresh two-step code (`sellers.offer-review-stop.change`) and a reason.
 */
export const SELLERS_OFFER_REVIEW_STOP_MANAGE = definePermission('sellers', {
  key: 'sellers.offer-review-stop.manage',
  scope: 'platform',
  protected: true,
});

/**
 * The Activity tab of the admin seller page (seller page v2, phase 9): who changed what on one
 * seller and when, from the audit rows of every module about the seller, and its file. Field names
 * only, never a value. Platform scope, protected: no custom role can hold it, so only the Platform
 * Administrator system role (which holds every platform key) sees the tab.
 */
export const SELLERS_SELLER_ACTIVITY_VIEW = definePermission('sellers', {
  key: 'sellers.seller-activity.view',
  scope: 'platform',
  protected: true,
});

/**
 * Read the store's opening hours and special days (ADR-0064; seller panel upgrade PR 1.1). Seller
 * scope, not protected; the Seller Owner holds every seller key. Approved sellers only. The hours
 * are public; the key hides the page from a member who has no use for it.
 */
export const SELLERS_STORE_HOURS_VIEW = definePermission('sellers', {
  key: 'sellers.store-hours.view',
  scope: 'seller',
  protected: false,
  readableWhenActingAs: true,
});

/**
 * Change the store's opening hours and special days (ADR-0064). They decide when buyers get their
 * orders, so the key is apart from the other store settings. Seller scope, not protected. Approved
 * sellers only; every change is audited and no admin approves it.
 */
export const SELLERS_STORE_HOURS_MANAGE = definePermission('sellers', {
  key: 'sellers.store-hours.manage',
  scope: 'seller',
  protected: false,
});

/**
 * Set the store busy, pause it, close it for days, and end any of them (ADR-0064). Apart from the
 * hours, so that whoever runs the counter can pause without changing the week. Seller scope, not
 * protected. Approved sellers only; every change is audited. Every member reads the status.
 */
export const SELLERS_STORE_STATUS_MANAGE = definePermission('sellers', {
  key: 'sellers.store-status.manage',
  scope: 'seller',
  protected: false,
});

/**
 * Read a seller's tax registration on the admin seller page (ADR-0073 decision 10): the periods and
 * their corrections, the register's answers, the reasons and the evidence files. Platform scope,
 * protected.
 */
export const SELLERS_TAX_REGISTRATION_VIEW = definePermission('sellers', {
  key: 'sellers.tax-registration.view',
  scope: 'platform',
  protected: true,
});

/**
 * Record, change, correct or confirm a seller's tax registration with evidence, and ask the register
 * again for an approved seller (ADR-0073 decisions 2.6, 2.7, 3.1, 3.3 and 10). Platform scope,
 * protected; every change also needs a reason and a fresh two-step code
 * (`sellers.tax-registration.change`).
 */
export const SELLERS_TAX_REGISTRATION_MANAGE = definePermission('sellers', {
  key: 'sellers.tax-registration.manage',
  scope: 'platform',
  protected: true,
});

/**
 * Change the highest minimum order any seller may set (Settings > Delivery). It decides how much a
 * buyer can be made to spend in every shop, so it is a protected platform key; a change also needs a
 * fresh two-step code (`sellers.minimum-order-limit.change`).
 */
export const SELLERS_MINIMUM_ORDER_LIMIT_MANAGE = definePermission('sellers', {
  key: 'sellers.minimum-order-limit.manage',
  scope: 'platform',
  protected: true,
});

export const SELLERS_PERMISSIONS = declarePermissions('sellers', [
  SELLERS_BLOG_ACCESS_EDIT,
  SELLERS_BUSINESS_ACTIVITY_MANAGE,
  SELLERS_BUSINESS_ACTIVITY_VIEW,
  SELLERS_BUSINESS_DETAILS_VIEW,
  SELLERS_BUSINESS_IDENTITY_EDIT,
  SELLERS_MINIMUM_ORDER_LIMIT_MANAGE,
  SELLERS_OFFER_REVIEW_FULL_MANAGE,
  SELLERS_OFFER_REVIEW_STOP_MANAGE,
  SELLERS_OFFER_REVIEW_TRUST_MANAGE,
  SELLERS_SAVED_FILTER_SHARE,
  SELLERS_SELLER_ACTIVITY_VIEW,
  SELLERS_SELLER_FILE_REVIEW,
  SELLERS_SELLER_HEALTH_RECALCULATE,
  SELLERS_SELLER_SETTINGS_EDIT,
  SELLERS_SELLER_VIEW,
  SELLERS_SERVICE_AREA_EDIT,
  SELLERS_SERVICE_AREA_MANAGE,
  SELLERS_STORE_HOURS_MANAGE,
  SELLERS_STORE_HOURS_VIEW,
  SELLERS_STORE_PROFILE_EDIT,
  SELLERS_STORE_PROFILE_VIEW,
  SELLERS_STORE_SETTINGS_EDIT,
  SELLERS_STORE_STATUS_MANAGE,
  SELLERS_TAX_REGISTRATION_MANAGE,
  SELLERS_TAX_REGISTRATION_VIEW,
]);
