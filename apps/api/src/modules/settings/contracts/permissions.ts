import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of settings (admin-editable Market settings, ADR-0026). The panels'
// reads of a setting (such as List paging) need no key: any signed-in panel user reads them
// (rule `own-resources`); changing one is an admin act. Each setting has its own pair of keys
// (`settings.<setting>.view` and `.manage`), declared here, so a role can be given one setting
// without the others (ADR-0026 decision 7).

/** See the List paging setting and its history. Each setting has its own view and manage keys. */
export const SETTINGS_LIST_PAGING_VIEW = definePermission('settings', {
  key: 'settings.list-paging.view',
  scope: 'platform',
  protected: false,
});

/** Change the List paging setting. */
export const SETTINGS_LIST_PAGING_MANAGE = definePermission('settings', {
  key: 'settings.list-paging.manage',
  scope: 'platform',
  protected: false,
});

/** See the Cart mode setting. */
export const SETTINGS_CART_MODE_VIEW = definePermission('settings', {
  key: 'settings.cart-mode.view',
  scope: 'platform',
  protected: false,
});

/** Change the Cart mode setting (single-store or multi-store cart). */
export const SETTINGS_CART_MODE_MANAGE = definePermission('settings', {
  key: 'settings.cart-mode.manage',
  scope: 'platform',
  protected: false,
});

/** See the Market's AI settings (the description writer's switch). */
export const SETTINGS_AI_VIEW = definePermission('settings', {
  key: 'settings.ai.view',
  scope: 'platform',
  protected: false,
});

/**
 * Change the Market's AI settings. Protected (ADR-0026 decision 7: the AI Market switch key is
 * protected): only the Platform Administrator holds it by definition, with the admin second factor.
 */
export const SETTINGS_AI_MANAGE = definePermission('settings', {
  key: 'settings.ai.manage',
  scope: 'platform',
  protected: true,
});

/** See the Offer review policy of the Market (Settings › Catalogue › Offer review). */
export const SETTINGS_OFFER_REVIEW_VIEW = definePermission('settings', {
  key: 'settings.offer-review.view',
  scope: 'platform',
  protected: false,
});

/**
 * Change the Offer review policy: the mode, the new seller count, the reference price rules, the
 * sampling percent and the badge rule. Protected (Hassan, PR #1329): one write can switch every
 * admin check on Offers off, badges included, so only the Platform Administrator holds it, with
 * the admin second factor, like `settings.ai.manage`.
 */
export const SETTINGS_OFFER_REVIEW_MANAGE = definePermission('settings', {
  key: 'settings.offer-review.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the Market's monthly revenue target (dashboards v2 phase 2). The admin dashboard's target
 * section also needs `commission-payouts.settlement.view` (it shows the GMV against it).
 */
export const SETTINGS_MONTHLY_REVENUE_TARGET_VIEW = definePermission('settings', {
  key: 'settings.monthly-revenue-target.view',
  scope: 'platform',
  protected: false,
});

/** Set or clear the Market's monthly revenue target. */
export const SETTINGS_MONTHLY_REVENUE_TARGET_MANAGE = definePermission('settings', {
  key: 'settings.monthly-revenue-target.manage',
  scope: 'platform',
  protected: false,
});

/**
 * Switch the Offer review emergency stop on or off (R0, design 9.5 b): protected, so only the
 * Platform Administrator holds it unless a senior custom role is given it, with the admin second
 * factor; a reason is always required.
 */
export const SETTINGS_OFFER_REVIEW_EMERGENCY_STOP = definePermission('settings', {
  key: 'settings.offer-review.emergency-stop',
  scope: 'platform',
  protected: true,
});

/**
 * See the Market's AI Gateway settings: the emergency stop and the caps (AI Gateway page,
 * docs/design/domain/platform-ai.md section 8).
 */
export const SETTINGS_AI_GATEWAY_VIEW = definePermission('settings', {
  key: 'settings.ai-gateway.view',
  scope: 'platform',
  protected: false,
});

/**
 * Change the Market's AI Gateway settings: the caps and the emergency stop. Protected (owner
 * decision Q4: only a senior admin changes gateway settings): only the Platform Administrator role
 * holds it unless a senior custom role is given it, with the admin second factor; raising a cap or
 * switching the stop off also spends a fresh two-step code.
 */
export const SETTINGS_AI_GATEWAY_MANAGE = definePermission('settings', {
  key: 'settings.ai-gateway.manage',
  scope: 'platform',
  protected: true,
});

/**
 * Change the Market's AI model choice (the External models tab, AI Gateway G4b): each task type's
 * priority list, its saver model and the saver threshold. Protected (owner decision Q4), like
 * `settings.ai-gateway.manage`; every change also spends a fresh two-step code. Seen with
 * `settings.ai-gateway.view`.
 */
export const SETTINGS_AI_MODELS_MANAGE = definePermission('settings', {
  key: 'settings.ai-models.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the Agents settings page (ADR-0045 decision 9): the module switch, the payout switches, the
 * rates, the join code lifetimes, the statement and payout days and the conversation limit.
 * Protected: the page holds money values, so only the Platform Administrator holds it unless a
 * senior custom role is given it (the Viewer role is not).
 */
export const SETTINGS_AGENTS_VIEW = definePermission('settings', {
  key: 'settings.agents.view',
  scope: 'platform',
  protected: true,
});

/**
 * Change the Agents settings (ADR-0045 decision 9, agents phase 2 B1). Protected: the page turns
 * the module and its payouts on and sets the agent rates, so only a senior admin holds it; every
 * change also spends a fresh two-step code (`settings.agents.change`).
 */
export const SETTINGS_AGENTS_MANAGE = definePermission('settings', {
  key: 'settings.agents.manage',
  scope: 'platform',
  protected: true,
});

/** See the Order acceptance settings: manual or automatic, the acceptance times and hours. */
export const SETTINGS_ORDER_ACCEPTANCE_VIEW = definePermission('settings', {
  key: 'settings.order-acceptance.view',
  scope: 'platform',
  protected: false,
});

/**
 * Change the Order acceptance settings (seller accept flow, phase 2). Protected: the choice decides
 * which paid orders the platform cancels and refunds by itself, so only the Platform
 * Administrator role holds it unless a senior custom role is given it; every change also spends a
 * fresh two-step code (`settings.order-acceptance.change`).
 */
export const SETTINGS_ORDER_ACCEPTANCE_MANAGE = definePermission('settings', {
  key: 'settings.order-acceptance.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the Social media settings page: the footer's networks and their links.
 * Protected like the manage key (and like `settings.reviews.view`): the Viewer default role
 * already holds the most keys a seeded role may list (40), so a new view key is given through a
 * custom role, and the Platform Administrator holds it by definition.
 */
export const SETTINGS_SOCIAL_MEDIA_VIEW = definePermission('settings', {
  key: 'settings.social-media.view',
  scope: 'platform',
  protected: true,
});

/**
 * Change the Social media settings (footer pages, phase 4). Protected: a link entered here is
 * shown on every page of the buyer site, so only the Platform Administrator role holds it unless
 * a senior custom role is given it. Every change is audited (set or not set; the text is on the
 * history row) and, where the Market reviews the area, reviewed.
 */
export const SETTINGS_SOCIAL_MEDIA_MANAGE = definePermission('settings', {
  key: 'settings.social-media.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the Business details page (Settings › General; footer management phase 4): the legal name,
 * trading name, ABN and address the footer, the search engines' organisation data and the mail
 * footer show. Protected like the Social media view key (the Viewer role is full).
 */
export const SETTINGS_BUSINESS_DETAILS_VIEW = definePermission('settings', {
  key: 'settings.business-details.view',
  scope: 'platform',
  protected: true,
});

/**
 * Change the Business details. Protected: the legal name and ABN are shown on every page of the
 * buyer site and in every mail, so only the Platform Administrator role holds it unless a senior
 * custom role is given it. Every change is audited (set or not set; the text is on the history
 * row) and, where the Market reviews the area, reviewed.
 */
export const SETTINGS_BUSINESS_DETAILS_MANAGE = definePermission('settings', {
  key: 'settings.business-details.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the Storefront settings › Product listings tab: how the buyer site's product pages bring
 * more products. Protected like the Social media view key: the Viewer default role already holds
 * the most keys a seeded role may list, so it is given through a custom role.
 */
export const SETTINGS_STOREFRONT_LISTING_VIEW = definePermission('settings', {
  key: 'settings.storefront-listing.view',
  scope: 'platform',
  protected: true,
});

/**
 * Change the Product listings tab (lazy load phase 1). Protected: it changes how every product
 * page of the buyer site loads. Audited per setting and reviewed where the Market reviews the area.
 */
export const SETTINGS_STOREFRONT_LISTING_MANAGE = definePermission('settings', {
  key: 'settings.storefront-listing.manage',
  scope: 'platform',
  protected: true,
});

/** See the Seller sign-up page (Settings › Sellers): whether the Market takes new sellers. */
export const SETTINGS_SELLER_SIGN_UP_VIEW = definePermission('settings', {
  key: 'settings.seller-sign-up.view',
  scope: 'platform',
  protected: true,
});

/**
 * Open or close seller sign-up and set the days to answer an application. Protected: opening it lets
 * anyone create a seller account, closing it stops every new seller. Every change needs a fresh two-step code
 * (`settings.seller-sign-up.change`), is audited and reviewed where the Market reviews the area.
 */
export const SETTINGS_SELLER_SIGN_UP_MANAGE = definePermission('settings', {
  key: 'settings.seller-sign-up.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See and change the Orders › Order alerts page (panel sound phase 1): how the seller panel rings
 * for a waiting order. Protected like the other settings keys given through a role.
 */
export const SETTINGS_ORDER_ALERTS_VIEW = definePermission('settings', {
  key: 'settings.order-alerts.view',
  scope: 'platform',
  protected: true,
});
export const SETTINGS_ORDER_ALERTS_MANAGE = definePermission('settings', {
  key: 'settings.order-alerts.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See and change the Orders › Admin alerts page (panel sound phase 1): which notices ring in every
 * admin's panel. What is in force needs no key: every admin's panel reads it.
 */
export const SETTINGS_ADMIN_ALERTS_VIEW = definePermission('settings', {
  key: 'settings.admin-alerts.view',
  scope: 'platform',
  protected: true,
});
export const SETTINGS_ADMIN_ALERTS_MANAGE = definePermission('settings', {
  key: 'settings.admin-alerts.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the Catalogue › Allergen data entry page (diet and allergen plan, DA1): which entry methods
 * sellers may use, whether the label reading can work (AI status), the computed label thresholds
 * and the "free from" coverage. Protected, like the other settings view keys given through a role.
 */
export const SETTINGS_FOOD_DATA_VIEW = definePermission('settings', {
  key: 'settings.food-data.view',
  scope: 'platform',
  protected: true,
});

/**
 * Change the Allergen data entry page (DA1). Protected: it decides whether a model may read pack
 * labels for sellers and which diet labels buyers see. Every change spends a fresh two-step code
 * and is audited per setting.
 */
export const SETTINGS_FOOD_DATA_MANAGE = definePermission('settings', {
  key: 'settings.food-data.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the Market's buyer reviews settings (reviews v2 phase 0): the status, the emergency stop,
 * the windows, the publish mode, the automatic checks and the seller tools, with their history.
 * Protected, like the old reviews switch's `reviews.settings.view`: only the Platform
 * Administrator holds it unless a senior custom role is given it (the Viewer role is not).
 */
export const SETTINGS_REVIEWS_VIEW = definePermission('settings', {
  key: 'settings.reviews.view',
  scope: 'platform',
  protected: true,
});

/**
 * Change the Market's buyer reviews settings and switch their emergency stop. Protected: the status
 * and the publish mode decide whether buyers' words are shown at all and whether a moderator sees
 * them first; every change also spends a fresh two-step code (`settings.reviews.change`).
 */
export const SETTINGS_REVIEWS_MANAGE = definePermission('settings', {
  key: 'settings.reviews.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the Market's blocked words list, its categories and their actions (unified blocked words;
 * Settings › Content › Blocked words, phase 3). Protected like the Reviews keys it was split from:
 * the migration gives it to every role that held `settings.reviews.view`.
 */
export const SETTINGS_CONTENT_VIEW = definePermission('settings', {
  key: 'settings.content.view',
  scope: 'platform',
  protected: true,
});

/**
 * Add, import, remove and categorise blocked words, and change the categories and their actions.
 * Protected: one change can let any word through every form of the Market; every change also
 * spends a fresh two-step code. The migration gives it to every role that held
 * `settings.reviews.manage`.
 */
export const SETTINGS_CONTENT_MANAGE = definePermission('settings', {
  key: 'settings.content.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the Storefront › Buyer sign-in page: which sign-in providers the buyer site offers and
 * whether the server is set up for each. Protected, like the other settings keys given through a
 * role.
 */
export const SETTINGS_SIGN_IN_METHODS_VIEW = definePermission('settings', {
  key: 'settings.sign-in-methods.view',
  scope: 'platform',
  protected: true,
});

/**
 * Switch a buyer sign-in provider on or off. Protected: it opens or closes a way into every
 * buyer's account. Every change spends a fresh two-step code and is audited per setting.
 */
export const SETTINGS_SIGN_IN_METHODS_MANAGE = definePermission('settings', {
  key: 'settings.sign-in-methods.manage',
  scope: 'platform',
  protected: true,
});

/** See the Tax settings page (Settings › Money › Tax settings). */
export const SETTINGS_TAX_VIEW = definePermission('settings', {
  key: 'settings.tax.view',
  scope: 'platform',
  protected: true,
});

/**
 * Change the Tax settings page. Protected: one setting is how long a seller gets to settle a
 * difference with the register, another whether one admin alone may approve a tax change. Those two need a stored
 * proposal and a two-step code for it (`settings.tax-control.change`).
 */
export const SETTINGS_TAX_MANAGE = definePermission('settings', {
  key: 'settings.tax.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the Connections page: which outside services have a key, its last four characters and who changed
 * it. Protected: it tells what the platform depends on (ADR-0080 decision 7).
 */
export const SETTINGS_CONNECTIONS_VIEW = definePermission('settings', {
  key: 'settings.connections.view',
  scope: 'platform',
  protected: true,
});

/**
 * See the law and tax rules of the Market and every change of them (ADR-0076). Protected, like the
 * other settings view keys given through a role.
 */
export const SETTINGS_LAW_RULES_VIEW = definePermission('settings', {
  key: 'settings.law-rules.view',
  scope: 'platform',
  protected: true,
});

/**
 * Save, replace, restore and remove the keys of outside services. Protected, and each change needs a
 * two-step code for exactly that change (`settings.connections.change`).
 */
export const SETTINGS_CONNECTIONS_MANAGE = definePermission('settings', {
  key: 'settings.connections.manage',
  scope: 'platform',
  protected: true,
});

/**
 * Schedule or cancel a change of a law and tax rule (ADR-0076). Protected: a rule decides what a buyer's
 * invoice says, what a seller is paid and what is deleted. Every change takes a reason and a fresh
 * two-step code given for it.
 */
export const SETTINGS_LAW_RULES_MANAGE = definePermission('settings', {
  key: 'settings.law-rules.manage',
  scope: 'platform',
  protected: true,
});

export const SETTINGS_PERMISSIONS = declarePermissions('settings', [
  SETTINGS_CONNECTIONS_MANAGE,
  SETTINGS_CONNECTIONS_VIEW,
  SETTINGS_AGENTS_MANAGE,
  SETTINGS_AGENTS_VIEW,
  SETTINGS_AI_GATEWAY_MANAGE,
  SETTINGS_AI_GATEWAY_VIEW,
  SETTINGS_AI_MANAGE,
  SETTINGS_AI_MODELS_MANAGE,
  SETTINGS_AI_VIEW,
  SETTINGS_CART_MODE_MANAGE,
  SETTINGS_CART_MODE_VIEW,
  SETTINGS_CONTENT_MANAGE,
  SETTINGS_CONTENT_VIEW,
  SETTINGS_LIST_PAGING_MANAGE,
  SETTINGS_LIST_PAGING_VIEW,
  SETTINGS_MONTHLY_REVENUE_TARGET_MANAGE,
  SETTINGS_MONTHLY_REVENUE_TARGET_VIEW,
  SETTINGS_OFFER_REVIEW_EMERGENCY_STOP,
  SETTINGS_OFFER_REVIEW_MANAGE,
  SETTINGS_OFFER_REVIEW_VIEW,
  SETTINGS_ORDER_ACCEPTANCE_MANAGE,
  SETTINGS_ORDER_ACCEPTANCE_VIEW,
  SETTINGS_REVIEWS_MANAGE,
  SETTINGS_REVIEWS_VIEW,
  SETTINGS_SOCIAL_MEDIA_MANAGE,
  SETTINGS_SOCIAL_MEDIA_VIEW,
  SETTINGS_BUSINESS_DETAILS_MANAGE,
  SETTINGS_BUSINESS_DETAILS_VIEW,
  SETTINGS_SELLER_SIGN_UP_MANAGE,
  SETTINGS_SELLER_SIGN_UP_VIEW,
  SETTINGS_STOREFRONT_LISTING_MANAGE,
  SETTINGS_STOREFRONT_LISTING_VIEW,
  SETTINGS_ORDER_ALERTS_MANAGE,
  SETTINGS_ORDER_ALERTS_VIEW,
  SETTINGS_ADMIN_ALERTS_MANAGE,
  SETTINGS_ADMIN_ALERTS_VIEW,
  SETTINGS_FOOD_DATA_MANAGE,
  SETTINGS_FOOD_DATA_VIEW,
  SETTINGS_SIGN_IN_METHODS_MANAGE,
  SETTINGS_SIGN_IN_METHODS_VIEW,
  SETTINGS_TAX_MANAGE,
  SETTINGS_TAX_VIEW,
  SETTINGS_LAW_RULES_MANAGE,
  SETTINGS_LAW_RULES_VIEW,
]);
