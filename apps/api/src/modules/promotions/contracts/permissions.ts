import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of promotions (promotions package T1). Keys are three segments with the
// module first (platform-foundations 6.1), so the plan's `promotions.manage`, `promotions.view`
// and `seller.promotions.manage` are `promotions.promotion.manage`, `promotions.promotion.view`
// and `promotions.own-promotion.manage`. The Market switch is protected like reviews' and wallet's:
// only the Platform Administrator holds it by definition.

/** Create, edit, pause and set the budget of platform promotions; pause any promotion; review queue. Protected: it moves platform money. */
export const PROMOTIONS_PROMOTION_MANAGE = definePermission('promotions', {
  key: 'promotions.promotion.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the promotions list with usage counts only: no cost, budget or share fields (a Viewer sees
 * no financial data; owner decision of 28 October). Not protected, so a read-only role may hold it.
 */
export const PROMOTIONS_PROMOTION_VIEW = definePermission('promotions', {
  key: 'promotions.promotion.view',
  scope: 'platform',
  protected: false,
});

/** Create, edit, pause and resume the seller's own promotions; opt in to co-funded campaigns. */
export const PROMOTIONS_OWN_PROMOTION_MANAGE = definePermission('promotions', {
  key: 'promotions.own-promotion.manage',
  scope: 'seller',
  protected: false,
});

/**
 * Give the customer of a paid order an apology coupon, within the Market's limits; above them it
 * waits for `promotions.apology-coupon.approve`. Protected: it spends platform money.
 */
export const PROMOTIONS_APOLOGY_COUPON_GIVE = definePermission('promotions', {
  key: 'promotions.apology-coupon.give',
  scope: 'platform',
  protected: true,
});

/** Approve or decline another admin's apology coupon above a limit; never one's own. Protected. */
export const PROMOTIONS_APOLOGY_COUPON_APPROVE = definePermission('promotions', {
  key: 'promotions.apology-coupon.approve',
  scope: 'platform',
  protected: true,
});

/**
 * Approve or decline another admin's gift coupon above a limit, or a promotion that can give one
 * buyer as much; never one's own. A key of its own:
 * whoever gives gifts (`promotions.promotion.manage`) or decides on apologies does not decide on
 * gifts by that. Protected: it spends platform money.
 */
export const PROMOTIONS_GIFT_COUPON_APPROVE = definePermission('promotions', {
  key: 'promotions.gift-coupon.approve',
  scope: 'platform',
  protected: true,
});

/** See the promotions state of the Market (off or active). Protected. */
export const PROMOTIONS_SETTINGS_VIEW = definePermission('promotions', {
  key: 'promotions.settings.view',
  scope: 'platform',
  protected: true,
});

/**
 * Move the Market's promotions between off and active, and change, approve and cancel the limits of
 * discounts, rewards and coupons. Protected.
 */
export const PROMOTIONS_SETTINGS_MANAGE = definePermission('promotions', {
  key: 'promotions.settings.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the buyer referral reward, its versions and the referrals; whose they are needs
 * `customers.customers.view` as well. Protected.
 */
export const PROMOTIONS_REFERRAL_VIEW = definePermission('promotions', {
  key: 'promotions.referral.view',
  scope: 'platform',
  protected: true,
});

/** Release or refuse a referral that waits for a person. Protected: a release spends platform money. */
export const PROMOTIONS_REFERRAL_DECIDE = definePermission('promotions', {
  key: 'promotions.referral.decide',
  scope: 'platform',
  protected: true,
});

/** Publish the buyer referral reward, with a fresh two-step code. Protected: it spends platform money. */
export const PROMOTIONS_REFERRAL_PROGRAM_PUBLISH = definePermission('promotions', {
  key: 'promotions.referral-program.publish',
  scope: 'platform',
  protected: true,
});

export const PROMOTIONS_PERMISSIONS = declarePermissions('promotions', [
  PROMOTIONS_APOLOGY_COUPON_APPROVE,
  PROMOTIONS_APOLOGY_COUPON_GIVE,
  PROMOTIONS_GIFT_COUPON_APPROVE,
  PROMOTIONS_OWN_PROMOTION_MANAGE,
  PROMOTIONS_PROMOTION_MANAGE,
  PROMOTIONS_PROMOTION_VIEW,
  PROMOTIONS_REFERRAL_PROGRAM_PUBLISH,
  PROMOTIONS_REFERRAL_DECIDE,
  PROMOTIONS_REFERRAL_VIEW,
  PROMOTIONS_SETTINGS_MANAGE,
  PROMOTIONS_SETTINGS_VIEW,
]);
