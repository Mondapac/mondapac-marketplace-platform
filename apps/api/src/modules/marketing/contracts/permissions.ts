import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of marketing (marketing plan PR 4.1). Both keys are protected: a
// campaign shows platform budgets, which a read-only or support role never sees.

/** See the campaigns, their budgets and offers, and the occasion calendar. Protected. */
export const MARKETING_CAMPAIGN_VIEW = definePermission('marketing', {
  key: 'marketing.campaign.view',
  scope: 'platform',
  protected: true,
});

/** Create, edit, schedule and delete campaigns, and confirm the dates of an occasion. Protected. */
export const MARKETING_CAMPAIGN_MANAGE = definePermission('marketing', {
  key: 'marketing.campaign.manage',
  scope: 'platform',
  protected: true,
});

export const MARKETING_PERMISSIONS = declarePermissions('marketing', [
  MARKETING_CAMPAIGN_MANAGE,
  MARKETING_CAMPAIGN_VIEW,
]);
