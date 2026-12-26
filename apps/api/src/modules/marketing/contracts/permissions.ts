import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of marketing (marketing plan PR 4.1, 3.5). The campaign keys are
// protected: a campaign shows platform budgets, which a read-only or support role never sees.

/** See the campaigns, their budgets and offers, and the occasion calendar. Protected. */
export const MARKETING_CAMPAIGN_VIEW = definePermission('marketing', {
  key: 'marketing.campaign.view',
  scope: 'platform',
  protected: true,
});

/** Create, edit, schedule and delete campaigns, and keep the occasions and their dates. Protected. */
export const MARKETING_CAMPAIGN_MANAGE = definePermission('marketing', {
  key: 'marketing.campaign.manage',
  scope: 'platform',
  protected: true,
});

/** See the terms of the shop referral program and its referrals. Protected. */
export const MARKETING_SELLER_REFERRAL_VIEW = definePermission('marketing', {
  key: 'marketing.seller-referral.view',
  scope: 'platform',
  protected: true,
});

/** Publish the terms of the shop referral program and decide a referral. Protected. */
export const MARKETING_SELLER_REFERRAL_MANAGE = definePermission('marketing', {
  key: 'marketing.seller-referral.manage',
  scope: 'platform',
  protected: true,
});

/**
 * Invite another shop, see how the shop's own referrals go, and take part in one as a new shop. The
 * Seller Owner holds it; no default role does (FE-20261225-seller-referral-default-roles).
 */
export const MARKETING_OWN_SELLER_REFERRAL_MANAGE = definePermission('marketing', {
  key: 'marketing.own-seller-referral.manage',
  scope: 'seller',
  protected: false,
});

export const MARKETING_PERMISSIONS = declarePermissions('marketing', [
  MARKETING_CAMPAIGN_MANAGE,
  MARKETING_CAMPAIGN_VIEW,
  MARKETING_OWN_SELLER_REFERRAL_MANAGE,
  MARKETING_SELLER_REFERRAL_MANAGE,
  MARKETING_SELLER_REFERRAL_VIEW,
]);
