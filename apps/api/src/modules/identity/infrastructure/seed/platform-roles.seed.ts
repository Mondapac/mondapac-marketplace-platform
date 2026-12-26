import type { SeededRole } from '../../application/ports/role-seed';

/**
 * The platform scope's roles (identity design 5.6). Slice 5 seeded the system role, the
 * Platform Administrator, so the first admin of a Market (7.4, slice 7) has a role to receive.
 * Slice 8a-1 adds the default admin roles of 5.6 with their Phase 2 keys: the owner's proposal
 * (assumptions A1 to A5 of `panels-ux-strategy.md`); each later module's gate decides which of
 * them receive its keys (R10). A default role never lists a protected key.
 *
 * **A change of a role here raises its `seedVersion`.** The seed routine applies a newer version
 * to the stored row key by key, with an `identity.role.seed-applied` audit row; it never applies
 * an older one. No admin account is created by any seed (slice 7 owns the first admin).
 */
export const PLATFORM_ROLES_SEED: readonly SeededRole[] = [
  {
    scope: 'platform',
    kind: 'system',
    seedCode: 'platform-administrator',
    seedVersion: 1,
    nameKey: 'identity.role.platform-administrator',
    permissionKeys: [],
  },
  {
    // A1: review and decide seller applications.
    scope: 'platform',
    kind: 'default',
    seedCode: 'onboarding-compliance',
    // Version 2 adds `sellers.seller-file.review` (sellers design 6.1: record review checks, run a
    // re-lookup, record a manual register check); a Market seeded at version 1 gets it on its
    // next SeedRoles run. Version 3 adds `sellers.seller.view` (the admin seller list, sellers
    // slice 6). Version 4 adds `sellers.business-details.view` (the review page, which decrypts
    // business data, sellers slice 7a-read): every default role that holds
    // `identity.seller-access.approve` holds it too, because the gate has no "any of" (sellers
    // design 6.2, Hassan M4); the seed contract test checks the pairing. Version 5 adds
    // `certification.seller-certificate.view` and `.review` (certification slice 7: the review
    // queue, the review page, checks, scope and issuer confirmation). All three decisions (approve,
    // request changes, decline) need the protected `.approve`, which is not listed: a default role
    // never lists a protected key (R11), the Platform Administrator grants it. Version 6 adds
    // `certification.issuer.view` (certification slice 6: the issuer request queue and the typed
    // name); answering needs the protected `certification.issuer.edit`, not listed. Version 7
    // adds `certification.type.view` (certification slice 12: every default admin role reads the
    // types; the protected `certification.type.edit` is not listed). Version 8 adds
    // `sellers.seller-health.recalculate` (seller health: the admin's "Recalculate now" queues a
    // recount of one seller; owner decision 5 Nov 2026). Version 9 adds
    // `sellers.seller-settings.edit` (sellers design 6.1: the "May propose categories" switch,
    // SEL-26; Hassan I4 on #705). Version 10 adds `legal.seller-acceptance.view` (seller sign-up
    // journey PR 2.4b): the review page shows which documents the seller agreed to, and when.
    seedVersion: 10,
    nameKey: 'identity.role.onboarding-compliance',
    permissionKeys: [
      'identity.seller-access.view',
      'identity.seller-access.approve',
      'identity.seller-access.suspend',
      'identity.seller-account.create',
      'sellers.seller-file.review',
      'sellers.seller.view',
      'sellers.business-details.view',
      'certification.seller-certificate.view',
      'certification.seller-certificate.review',
      'certification.issuer.view',
      'certification.type.view',
      'sellers.seller-health.recalculate',
      'sellers.seller-settings.edit',
      'legal.seller-acceptance.view',
    ],
  },
  {
    // A2: review products and revisions.
    scope: 'platform',
    kind: 'default',
    seedCode: 'catalogue-moderator',
    // Version 2 adds `catalog.platform-product.edit` (catalog design 8.1, CAT-41; request I-1,
    // slice I-1a: create, edit, submit and revert PLATFORM products); a Market seeded at version
    // 1 gets it on its next SeedRoles run. Version 3 adds `sellers.seller.view`. Version 4 adds
    // `pricing.price-hold.view` (pricing design 5.3, slice 4: the review queue). The protected
    // `pricing.price-hold.decide` is not listed: a default role never lists a protected key (R11),
    // the Platform Administrator grants it (pricing H4). Version 5 adds `catalog.product.view` and
    // `catalog.product.approve` (catalog design 8.1: the Offer review queue, approve and request
    // changes; both unprotected). Version 6 adds `certification.type.view` (certification slice 12).
    // Version 7 adds `certification.claim-policy.view` (certification slice 13: the claim basis
    // policies; the protected `certification.claim-policy.edit` is not listed). Version 8 adds
    // `certification.product-certificate.view` (certification slice 14: manufacturer certificates
    // and their coverage; the protected `.edit` and `.approve` are not listed). Version 9 adds
    // `catalog.product.pause` and `catalog.product.delete` (catalog design 4.1, 4.1a, 8.1: the
    // bulk Deactivate, Activate and Delete of the Products page; both unprotected). The protected
    // `catalog.platform-product.retire` is not listed. Version 10 adds `catalog.saved-filter.share`
    // (catalog design 9.2d: save a filter for every admin of the Market; unprotected). Version 11
    // adds `catalog.platform-import.run` (catalog design 14a: the admin Import products page;
    // unprotected, since every row still needs `catalog.platform-product.edit`, which this role
    // holds). Version 12 adds `catalog.attribute.view` (attributes package A1: the read-only
    // Attributes page; the protected `catalog.attribute.edit` is not listed). Version 13 adds
    // `catalog.category-tree.view` and `.edit` (categories package C1, plan section 11); the
    // protected `.restructure` and `.import` are not listed. Version 14 adds
    // `catalog.attribute-suggestion.decide` (attributes package A5: approve, map or reject a
    // seller's suggested value; unprotected, it adds one value to a published attribute that is not
    // `material` and nothing else). Version 15 adds `catalog.variant.view` (variants V6: the
    // read-only Catalogue > Variants page); the protected `catalog.variant-type.edit` is not listed.
    // Version 16 adds `catalog.category-proposal.decide` (categories C9: approve or reject a
    // seller's shelf proposal; unprotected; the protected `catalog.seller-category.promote-merge`
    // is not listed) and `sellers.seller-settings.edit` (sellers design 6.1: the "May propose
    // categories" switch, SEL-26; Hassan I4 on #705).
    // Version 17 adds `catalog.variant-request.review` (variants V7: decide a seller's request for
    // a new variant; unprotected, approving also needs `catalog.platform-product.edit`, which this
    // role holds).
    seedVersion: 17,
    nameKey: 'identity.role.catalogue-moderator',
    permissionKeys: [
      'identity.seller-access.view',
      'catalog.platform-product.edit',
      'catalog.product.view',
      'catalog.product.approve',
      'catalog.product.pause',
      'catalog.product.delete',
      'catalog.saved-filter.share',
      'catalog.platform-import.run',
      'catalog.attribute.view',
      'catalog.category-tree.view',
      'catalog.category-tree.edit',
      'catalog.attribute-suggestion.decide',
      'catalog.variant.view',
      'catalog.variant-request.review',
      'catalog.category-proposal.decide',
      'sellers.seller.view',
      'sellers.seller-settings.edit',
      'pricing.price-hold.view',
      'certification.type.view',
      'certification.claim-policy.view',
      'certification.product-certificate.view',
    ],
  },
  {
    // A3: help sellers and customers day to day.
    scope: 'platform',
    kind: 'default',
    seedCode: 'operations-support',
    // Version 2 adds `sellers.seller.view` (the admin seller list, sellers slice 6). Version 3
    // adds `certification.type.view` (certification slice 12). Version 4 adds
    // `catalog.attribute.view` (attributes package A1: the read-only Attributes page). Version 5 adds
    // `catalog.category-tree.view` (categories package C1). Version 6 adds `catalog.variant.view`
    // (variants V6: the read-only Variants page).
    seedVersion: 6,
    nameKey: 'identity.role.operations-support',
    permissionKeys: [
      'identity.seller-access.view',
      'identity.customer-account.view',
      'identity.customer-account.disable',
      'identity.seller-account.reset-second-factor',
      'sellers.seller.view',
      'certification.type.view',
      'catalog.attribute.view',
      'catalog.category-tree.view',
      'catalog.variant.view',
    ],
  },
  {
    // A4: payouts, commission, ledgers.
    scope: 'platform',
    kind: 'default',
    seedCode: 'finance',
    // Version 2 adds `sellers.seller.view` (the admin seller list, sellers slice 6). Version 3
    // adds `certification.type.view` (certification slice 12).
    seedVersion: 3,
    nameKey: 'identity.role.finance',
    permissionKeys: [
      'identity.seller-access.view',
      'sellers.seller.view',
      'certification.type.view',
    ],
  },
  {
    // Read-only access for oversight: every unprotected `view` key of the platform scope.
    scope: 'platform',
    kind: 'default',
    seedCode: 'viewer',
    // Version 2 adds `sellers.seller.view`, an unprotected `view` key of the platform scope
    // (sellers design 6.1, slice 6). The other default roles of 6.1 got it in their version bumps.
    // Version 3 adds `pricing.price-hold.view` (pricing design 5.3, slice 4). Version 4 adds
    // `catalog.product.view`, an unprotected `view` key of the platform scope (catalog design 8.1).
    // Version 5 adds `ordering.order.view`, likewise unprotected (Phase 5 package 1).
    // Version 6 adds `shipping.flat-fee.view`, likewise unprotected (Phase 5 package 4).
    // Version 7 adds `commission-payouts.settlement.view`, likewise unprotected (Phase 5 package 5).
    // Version 8 adds `payments.connected-account.view`, likewise unprotected (Phase 5 package 3).
    // Version 9 adds `notifications.support-contact.view`, likewise unprotected (support contact).
    // Version 10 adds `certification.seller-certificate.view`, likewise unprotected (certification
    // slice 7). The review key reads decrypted certificate fields and is not a viewer key.
    // Version 11 adds `certification.type.view`, likewise unprotected (certification slice 12).
    // Version 12 adds `certification.claim-policy.view`, likewise unprotected (certification
    // slice 13). Version 13 adds `certification.product-certificate.view`, likewise unprotected
    // (certification slice 14; it never reads the number). Version 14 adds
    // `assistant.settings.view`, likewise unprotected (buyer assistant settings). Version 15 adds
    // `customers.account-deletion-settings.view`, likewise unprotected (customers package 5a).
    // Version 16 adds `shipping.fleet-selection.view`, likewise unprotected (delivery package 3).
    // Version 17 adds `commission-payouts.payout-terms.view`, likewise unprotected (Phase 5
    // package 6b); `.payout-terms.edit` and the payout-hold keys are protected and not listed.
    // Version 18 adds `commission-payouts.dispute.view`, likewise unprotected (Phase 5 package
    // 8b); the protected `commission-payouts.dispute.attribute` is not listed.
    // Version 19 adds `shipping.delivery-settings.view`, likewise unprotected (delivery package 4).
    // Version 20 adds `blog.post.read`, likewise unprotected (blog package 1); the keys that edit,
    // review, publish or pause a post are not listed.
    // Version 21 adds `promotions.promotion.view`, likewise unprotected (promotions package T1:
    // usage counts only); the manage keys of promotions are not listed.
    // Version 22 drops `shipping.flat-fee.view`, a retired key (delivery package 5): a stored role
    // keeps it harmlessly, as the registry still knows it.
    // Version 23 adds `customers.account-deletion-requests.view`, likewise unprotected (customers
    // package 5c); the protected `customers.buyer-account.delete` is not listed.
    // Version 24 adds `catalog.brand.read`, likewise unprotected (catalog brand package); the
    // brand edit key is not a viewer key.
    // Version 25 adds `catalog.attribute.view`, likewise unprotected (attributes package A1); the
    // protected `catalog.attribute.edit` is not a viewer key. Version 26 adds
    // `catalog.category-tree.view`, likewise unprotected (categories package C1); the edit,
    // restructure and import keys are not viewer keys. Version 27 adds
    // `settings.list-paging.view`, likewise unprotected (settings module: List paging); the
    // manage key is not a viewer key.
    // Version 28 drops `commission-payouts.payout-terms.view` (design 5.3, the owner's decision of
    // 2026-11-04): a seller's payout terms are financial data, not a viewer read. Unlike version 22
    // the key is live, so the seed upgrade removes it from the stored Viewer role, with an
    // audited `removedKeys` entry; a custom role that lists it is never touched (R10).
    // Version 29 adds `sellers.business-activity.view`, likewise unprotected (seller business
    // activities, ADR-0040); the `.manage` key is not a viewer key.
    // Version 30 adds `catalog.variant.view`, likewise unprotected (variants V6); the protected
    // `catalog.variant-type.edit` is not a viewer key.
    // Version 31 adds `storefront.seo.view`, likewise unprotected (SEO settings S1); the `.edit` and
    // protected `.manage` keys are not viewer keys.
    // Version 32 adds `settings.cart-mode.view`, likewise unprotected (settings module: Cart mode,
    // package B1); the manage key is not a viewer key.
    // Version 33 adds `settings.ai.view`, likewise unprotected (the AI description writer's switch
    // and model tier); the protected `settings.ai.manage` is not a viewer key.
    // Version 34 adds `ordering.refund-limits.view`, likewise unprotected (seller refund caps,
    // owner decision 2026-11-11); the protected `ordering.refund-limits.manage` is not a viewer key.
    // Version 35 adds `ordering.ship-to-retention.view`, likewise unprotected (how long a delivered
    // order's sealed address is kept, owner decision 2026-11-15); the protected
    // `ordering.ship-to-retention.manage` is not a viewer key.
    // Version 36 adds `shipping.carrier-delivery.view`, likewise unprotected (the carrier progress
    // column of the admin Shipments list, 2026-11-16); Viewer is the only default role that holds
    // `ordering.order.view`, and a custom role that holds it does not get the new key (R10).
    // Version 37 adds `settings.offer-review.view`, likewise unprotected (the Offer review policy,
    // ADR-0051); the manage key is not a viewer key.
    // Version 38 adds `settings.monthly-revenue-target.view`, likewise unprotected (dashboards v2
    // phase 2: the Market's monthly revenue target); the manage key is not a viewer key.
    // Version 39 adds `settings.ai-gateway.view`, likewise unprotected (AI Gateway G4a: the
    // Market's AI caps and emergency stop, numbers and a switch only); the protected
    // `settings.ai-gateway.manage` is not a viewer key.
    // Version 40 adds `settings.order-acceptance.view`, likewise unprotected (seller accept flow
    // phase 2: manual or automatic acceptance, its times and hours); the protected
    // `settings.order-acceptance.manage` is not a viewer key.
    // Version 41 adds `languages.language.view`, likewise unprotected (language module phase 3,
    // ADR-0057: the Market's buyer languages and their history); the protected
    // `languages.language.manage` and the translation keys are not viewer keys.
    seedVersion: 41,
    nameKey: 'identity.role.viewer',
    permissionKeys: [
      'identity.seller-access.view',
      'identity.customer-account.view',
      'identity.admin-account.view',
      'identity.platform-role.view',
      'catalog.product.view',
      'sellers.seller.view',
      'pricing.price-hold.view',
      'ordering.order.view',
      'commission-payouts.settlement.view',
      'payments.connected-account.view',
      'notifications.support-contact.view',
      'certification.seller-certificate.view',
      'certification.type.view',
      'certification.claim-policy.view',
      'certification.product-certificate.view',
      'assistant.settings.view',
      'customers.account-deletion-settings.view',
      'shipping.fleet-selection.view',
      'commission-payouts.dispute.view',
      'shipping.delivery-settings.view',
      'blog.post.read',
      'promotions.promotion.view',
      'customers.account-deletion-requests.view',
      'catalog.brand.read',
      'catalog.attribute.view',
      'catalog.category-tree.view',
      'settings.list-paging.view',
      'settings.offer-review.view',
      'sellers.business-activity.view',
      'catalog.variant.view',
      'storefront.seo.view',
      'settings.cart-mode.view',
      'settings.ai.view',
      'ordering.refund-limits.view',
      'ordering.ship-to-retention.view',
      'shipping.carrier-delivery.view',
      'settings.monthly-revenue-target.view',
      'settings.ai-gateway.view',
      'settings.order-acceptance.view',
      'languages.language.view',
    ],
  },
  {
    // Reviews seller certificates (certification slice 7). Reads the seller's store name and
    // business details for the holder-name check and records checks, scope and confirmation. It
    // cannot decide: approve, request changes and decline all need the protected
    // `certification.seller-certificate.approve`, which the Platform Administrator grants in a
    // custom role (do not add it here). Version 2 adds `certification.issuer.view` (certification
    // slice 6: the issuer request queue); the protected `certification.issuer.edit` is not listed.
    // Version 3 adds `certification.type.view` (certification slice 12); `.type.edit` is protected.
    scope: 'platform',
    kind: 'default',
    seedCode: 'certification-reviewer',
    // Version 4 adds `certification.product-certificate.view` (certification slice 14); the
    // protected `.approve` of manufacturer certificates is granted in a custom role.
    seedVersion: 4,
    nameKey: 'identity.role.certification-reviewer',
    permissionKeys: [
      'identity.seller-access.view',
      'sellers.seller.view',
      'sellers.business-details.view',
      'certification.seller-certificate.view',
      'certification.seller-certificate.review',
      'certification.issuer.view',
      'certification.type.view',
      'certification.product-certificate.view',
    ],
  },
];
