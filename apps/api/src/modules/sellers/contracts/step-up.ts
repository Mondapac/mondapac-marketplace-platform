import type { StepUpActionDeclaration } from '../../../platform/authz';

/** Switching a seller's Trusted-from-start flag (`PUT sellers/admin/:sellerId/offer-review/trusted`). */
export const SELLERS_OFFER_REVIEW_TRUST_STEP_UP = 'sellers.offer-review-trust.change';
/** Switching a seller's Offer review stop (`PUT sellers/admin/:sellerId/offer-review/stop`). */
export const SELLERS_OFFER_REVIEW_STOP_STEP_UP = 'sellers.offer-review-stop.change';
/**
 * Switching seller sign-up or delivery of a service area (`PUT sellers/admin/service-areas/:code/
 * switch`, ADR-0060 phase 2). Checked on the route and spent in the change's unit.
 */
export const SELLERS_SERVICE_AREA_SWITCH_STEP_UP = 'sellers.service-area.switch';
/**
 * Adding an area, editing its name, region or postcodes, or archiving it (`POST
 * sellers/admin/service-areas`, `PUT .../:code`, `POST .../:code/archive`, ADR-0060 phase 3).
 * Checked on the route and spent in the change's unit.
 */
export const SELLERS_SERVICE_AREA_SAVE_STEP_UP = 'sellers.service-area.save';

/**
 * An admin's recorded change of a seller's tax registration (`POST
 * sellers/admin/:sellerId/tax-registration/changes`; ADR-0073 decision 10.1): the code is given for
 * one stored draft, `<draft id>:<profile version>`, and spent in the change's unit.
 */
export const SELLERS_TAX_REGISTRATION_STEP_UP = 'sellers.tax-registration.change';

/** Changing the highest minimum order: the code is given for one setting, one amount and the change it follows. */
export const SELLERS_MINIMUM_ORDER_LIMIT_CHANGE_STEP_UP = 'sellers.minimum-order-limit.change';
/** Cancelling a change of the highest minimum order before its start: the code is given for that change. */
export const SELLERS_MINIMUM_ORDER_LIMIT_CANCEL_STEP_UP = 'sellers.minimum-order-limit.cancel';

/**
 * The step-up actions sellers owns (seller OTP policy): a seller's own rule decides whether each asks
 * for a fresh two-step code. Guarded on the seller route with `@RequiresStepUp`.
 */
export const SELLERS_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  {
    key: SELLERS_MINIMUM_ORDER_LIMIT_CHANGE_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  {
    key: SELLERS_MINIMUM_ORDER_LIMIT_CANCEL_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  { key: 'sellers.store-terms.change', defaultRequired: false, locked: false },
  // Admin action (issue #491): replacing a seller's business activities asks the admin session for
  // a fresh two-step code on `PUT /sellers/admin/:sellerId/business-activities`.
  {
    key: 'sellers.business-activity.change',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  // Admin actions (risk-based Offer approval slice 4): a switch whose "off" lowers review for many
  // Offers. The guard checks the proof on the route; the change spends it in its own unit.
  {
    key: SELLERS_OFFER_REVIEW_TRUST_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: SELLERS_OFFER_REVIEW_STOP_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  // ADR-0060 phase 2: an area's seller sign-up or delivery switch, on or off; both ways change who
  // may sign up or check out with delivery in a whole area.
  {
    key: SELLERS_SERVICE_AREA_SWITCH_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  // ADR-0060 phase 3: adding, reshaping or archiving an area changes which postcodes a whole area
  // serves.
  {
    key: SELLERS_SERVICE_AREA_SAVE_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  // ADR-0073 decision 10: what a seller's invoices will say about tax, for one prepared change.
  {
    key: SELLERS_TAX_REGISTRATION_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
];
