import type { StepUpActionDeclaration } from '../../../platform/authz';

/** Switching a category's "always review" flag (`PUT catalog/admin/categories/:id/offer-review`). */
export const CATALOG_CATEGORY_REVIEW_STEP_UP = 'catalog.category-review.change';
/** Switching a category's Offer review stop (`PUT catalog/admin/categories/:id/offer-review-stop`). */
export const CATALOG_OFFER_REVIEW_STOP_STEP_UP = 'catalog.offer-review-stop.change';
/** Switching the photo cutout on or changing its cap (`PUT catalog/admin/photo-studio/cutout`). */
export const CATALOG_PHOTO_CUTOUT_STEP_UP = 'catalog.photo-cutout.change';
/** Changing the photo studio settings (`PUT catalog/admin/photo-studio/settings`, phase 3a). */
export const CATALOG_PHOTO_STUDIO_STEP_UP = 'catalog.photo-studio.change';
/** Re-process all photos (`POST catalog/admin/photo-studio/reprocess`, phase 3b). */
export const CATALOG_PHOTO_STUDIO_REPROCESS_STEP_UP = 'catalog.photo-studio.reprocess';
/** Deactivating or deleting a business activity (single and bulk routes, business activities v2). */
export const CATALOG_BUSINESS_ACTIVITY_RETIRE_STEP_UP = 'catalog.business-activity.retire';
/** Adding or removing a seller's category exception (business activities v2 phase 4). */
export const CATALOG_SELLER_CATEGORY_EXCEPTION_STEP_UP = 'catalog.seller-category-exception.change';
/**
 * Setting a category's tax rule, or a category move that changes inherited tax (ADR-0073 decision
 * 10.1). Each code covers one stored draft on one version of the category tree (`taxDraftSubject`).
 */
export const CATALOG_CATEGORY_TAX_STEP_UP = 'catalog.category-tax.change';
/**
 * Correcting the tax category of sellers' products (tax section PR 1.6). Each code covers one stored
 * batch: its id, version and digest (`taxCorrectionSubject`).
 */
export const CATALOG_TAX_CORRECTION_STEP_UP = 'catalog.tax-category.override';

/**
 * The step-up actions catalog owns (seller OTP policy): a seller's own rule decides whether each asks
 * for a fresh two-step code. Guarded on the seller route with `@RequiresStepUp`.
 */
export const CATALOG_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  { key: 'catalog.offer.delete', defaultRequired: false, locked: false },
  // Admin actions (risk-based Offer approval slice 4): the category flags, whose "off" lowers
  // review for many Offers. The guard checks the proof on the route; the change spends it.
  {
    key: CATALOG_CATEGORY_REVIEW_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: CATALOG_OFFER_REVIEW_STOP_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  // Photo studio phase 2c-1: switching the cutout on (or its cap). Spent by the change, not
  // checked on the route, because switching it off alone needs no code.
  {
    key: CATALOG_PHOTO_CUTOUT_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  // Photo studio phase 3a: the studio settings (on, background, fill, shadow, retouch). Spent by
  // the change; switching the studio off alone needs no code.
  {
    key: CATALOG_PHOTO_STUDIO_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  // Photo studio phase 3b: Re-process all (queues every photo again; one press is up to 5000).
  // Spent by the start, which queues nothing when no photo waits (then no code is asked).
  {
    key: CATALOG_PHOTO_STUDIO_REPROCESS_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  // Tax section 1.3: spent by SetCategoryTaxRule and by CategoryMove, never checked on the route.
  {
    key: CATALOG_CATEGORY_TAX_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  // Tax section 1.6: spent by ProductTaxCorrectionConfirm, never checked on the route.
  {
    key: CATALOG_TAX_CORRECTION_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  // Business activities v2: Deactivate (moves sellers) and Delete. Checked on the route.
  {
    key: CATALOG_BUSINESS_ACTIVITY_RETIRE_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  // Business activities v2 phase 4: a seller's category exception widens what the seller may sell.
  // Checked on the route (add and remove).
  {
    key: CATALOG_SELLER_CATEGORY_EXCEPTION_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
];
