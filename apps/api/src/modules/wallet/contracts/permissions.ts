import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of wallet (customer wallet package 1). The switch decides whether the
// platform issues store credit at all, so both keys are protected platform keys: only the
// Platform Administrator holds them by definition. A customer's own reads need no key (rule
// `own-resources`).

/**
 * See the wallet state of the Market (off, active, paused or frozen). Protected for now: only the
 * Platform Administrator holds it, so no default role (viewer, finance) changes in this package;
 * package 2 adds the admin page and decides which roles see it.
 */
export const WALLET_SETTINGS_VIEW = definePermission('wallet', {
  key: 'wallet.settings.view',
  scope: 'platform',
  protected: true,
});

/** Move the Market's wallet between off, active, paused and frozen. */
export const WALLET_SETTINGS_MANAGE = definePermission('wallet', {
  key: 'wallet.settings.manage',
  scope: 'platform',
  protected: true,
});

/**
 * Change the wallet's numbers (most credit, expiry, the caps of an admin's credit), approve or cancel a
 * change (commission, payouts and money settings, PR 6). Apart from the switch's key, so a role that may
 * pause the wallet cannot raise a cap. Reading them takes `wallet.settings.view`.
 */
export const WALLET_LIMITS_MANAGE = definePermission('wallet', {
  key: 'wallet.limits.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See admin credit requests and a customer's wallet for the issuing screen (package 2a). Protected:
 * money issued by the platform, so only the Platform Administrator holds it, or a custom platform
 * role that a Platform Administrator grants.
 */
export const WALLET_CREDIT_VIEW = definePermission('wallet', {
  key: 'wallet.credit.view',
  scope: 'platform',
  protected: true,
});

/**
 * Issue promo store credit to a customer (package 2a): granted at once within the Market's caps,
 * else a pending request for a second admin. Protected, platform scope only: no seller or
 * customer can ever hold it.
 */
export const WALLET_CREDIT_ISSUE = definePermission('wallet', {
  key: 'wallet.credit.issue',
  scope: 'platform',
  protected: true,
});

/** Approve or reject another admin's pending credit request (maker-checker; package 2a). */
export const WALLET_CREDIT_APPROVE = definePermission('wallet', {
  key: 'wallet.credit.approve',
  scope: 'platform',
  protected: true,
});

/**
 * Settle all the store credit a customer has left, with their agreement, before their account is
 * deleted; or take back a wrong credit an admin gave, up to what is not spent. Protected, platform
 * scope only: it takes credit from a customer for good.
 */
export const WALLET_CREDIT_SETTLE = definePermission('wallet', {
  key: 'wallet.credit.settle',
  scope: 'platform',
  protected: true,
});

/**
 * Share a saved filter of the Credit requests list with every admin of the Market (and manage one
 * that somebody else shared). Unprotected; also needs `wallet.credit.view`.
 */
export const WALLET_SAVED_FILTER_SHARE = definePermission('wallet', {
  key: 'wallet.saved-filter.share',
  scope: 'platform',
  protected: false,
});

export const WALLET_PERMISSIONS = declarePermissions('wallet', [
  WALLET_CREDIT_APPROVE,
  WALLET_CREDIT_ISSUE,
  WALLET_CREDIT_SETTLE,
  WALLET_CREDIT_VIEW,
  WALLET_LIMITS_MANAGE,
  WALLET_SETTINGS_MANAGE,
  WALLET_SETTINGS_VIEW,
  WALLET_SAVED_FILTER_SHARE,
]);
