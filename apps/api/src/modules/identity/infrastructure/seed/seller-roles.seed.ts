import type { SeededRole } from '../../application/ports/role-seed';

/**
 * The seller scope's roles (identity design 5.6). Slice 5 seeded the system role, the Seller
 * Owner, whom every self-registered seller's founder receives (5.5). Slice 8a-1 adds the default
 * seller roles of 5.6: shared rows of the Market (no seller id, R9) that no use case of a seller
 * can change. Each default role receives its keys at their modules' gates (R10); Order Fulfilment
 * and Bookkeeper had none until BUG-026. No default role lists a protected key: protected seller
 * keys are not grantable to a default role (5.4 R11), so only the Seller Owner manages the team.
 *
 * **A change of a role here raises its `seedVersion`** (see `platform-roles.seed.ts`).
 *
 * **A new key goes into `additions`, never into `permissionKeys`** (seller panel upgrade 0.3; R15).
 * These rows are shared by every store, so a key in `permissionKeys` would widen every current
 * member at once. An addition reaches a new store at its creation and an existing store only when
 * its owner confirms "Update team access". A released revision is closed: the next change takes the
 * next number (test/contracts/role-seed.contract.spec.ts holds both rules).
 */

/** Seller panel upgrade 0.3: the daily work of a store (design section 8, second table). */
const TEAM_ACCESS_1 = 1;
/** The store's opening hours and status (ADR-0064, decision 10; same table). */
const TEAM_ACCESS_2 = 2;

export const SELLER_ROLES_SEED: readonly SeededRole[] = [
  {
    scope: 'seller',
    kind: 'system',
    seedCode: 'seller-owner',
    seedVersion: 1,
    nameKey: 'identity.role.seller-owner',
    permissionKeys: [],
  },
  {
    // Runs the shop day to day without owning it.
    scope: 'seller',
    kind: 'default',
    seedCode: 'store-manager',
    // Version 3 adds `catalog.own-product.edit` (catalog design 8.1: Store Manager and Catalogue
    // and Stock create, edit and submit the seller's own products and Offers; unprotected).
    // Version 4 adds `certification.own-certificate.view` and `.manage` (certification design 7.1).
    // Version 5 adds `catalog.own-import.run` (catalog design 14c: the seller Import page;
    // unprotected, since every row still needs `catalog.own-product.edit`, which this role holds).
    // Version 6 adds `catalog.own-category.propose` (categories C9: propose a shelf and cancel a
    // waiting proposal; unprotected, and the command also asks the sellers switch SEL-26).
    // Version 7 adds `assistant.seller-assistant.use` (seller assistant phase 0; unprotected: the
    // seller's plan and the Market's switch still decide, and the assistant writes nothing).
    // Version 8 offers the daily work of the store as additions: orders, stock, prices, discounts,
    // reviews, customers and the store profile. Not the bank account, the team, Cost
    // (`pricing.cost.view`), the customer export or declining an order (R14: it refunds).
    // Version 9 offers the opening hours and the store's status (revision 2).
    seedVersion: 9,
    nameKey: 'identity.role.store-manager',
    permissionKeys: [
      'identity.team-member.view',
      'identity.seller-role.view',
      'catalog.own-product.view',
      'catalog.own-product.edit',
      'catalog.own-import.run',
      'catalog.own-category.propose',
      'certification.own-certificate.view',
      'certification.own-certificate.manage',
      'assistant.seller-assistant.use',
    ],
    additions: [
      { key: 'ordering.seller-order.view', revision: TEAM_ACCESS_1 },
      { key: 'ordering.seller-order.mark-ready', revision: TEAM_ACCESS_1 },
      { key: 'ordering.seller-order.confirm-pickup', revision: TEAM_ACCESS_1 },
      { key: 'ordering.seller-order.mark-delivered', revision: TEAM_ACCESS_1 },
      { key: 'ordering.seller-order.note', revision: TEAM_ACCESS_1 },
      { key: 'inventory.stock.view', revision: TEAM_ACCESS_1 },
      { key: 'inventory.stock.edit', revision: TEAM_ACCESS_1 },
      { key: 'pricing.price.view', revision: TEAM_ACCESS_1 },
      { key: 'pricing.price.edit', revision: TEAM_ACCESS_1 },
      { key: 'promotions.own-promotion.manage', revision: TEAM_ACCESS_1 },
      { key: 'reviews.seller.view', revision: TEAM_ACCESS_1 },
      { key: 'reviews.seller.reply', revision: TEAM_ACCESS_1 },
      { key: 'reviews.seller.report', revision: TEAM_ACCESS_1 },
      { key: 'customers.seller-customers.view', revision: TEAM_ACCESS_1 },
      { key: 'sellers.store-profile.view', revision: TEAM_ACCESS_1 },
      { key: 'sellers.store-profile.edit', revision: TEAM_ACCESS_1 },
      { key: 'sellers.store-hours.view', revision: TEAM_ACCESS_2 },
      { key: 'sellers.store-hours.manage', revision: TEAM_ACCESS_2 },
      { key: 'sellers.store-status.manage', revision: TEAM_ACCESS_2 },
    ],
  },
  {
    // V2: accepts, packs and hands over orders.
    scope: 'seller',
    kind: 'default',
    seedCode: 'order-fulfilment',
    // Version 2 (BUG-026) gives the role the unprotected seller order keys of ordering design 5.6
    // that exist today: see the shop's orders, mark one ready, confirm a pickup by its code, mark
    // a shipped one delivered, and write an order note. Not `mark-unavailable`: it refunds the
    // customer, so it is protected (R11) and stays with the Seller Owner.
    // Version 3 offers the store's status and a look at the opening hours (revision 2): whoever runs
    // the counter can pause the store without changing its week.
    seedVersion: 3,
    nameKey: 'identity.role.order-fulfilment',
    permissionKeys: [
      'ordering.seller-order.view',
      'ordering.seller-order.mark-ready',
      'ordering.seller-order.confirm-pickup',
      'ordering.seller-order.mark-delivered',
      'ordering.seller-order.note',
    ],
    additions: [
      { key: 'sellers.store-hours.view', revision: TEAM_ACCESS_2 },
      { key: 'sellers.store-status.manage', revision: TEAM_ACCESS_2 },
    ],
  },
  {
    // Maintains offers, prices and stock. Keys at the catalog, pricing and inventory gates.
    scope: 'seller',
    kind: 'default',
    seedCode: 'catalogue-stock',
    // Version 3 adds `catalog.own-product.edit` (catalog design 8.1).
    // Version 4 adds `certification.own-certificate.view` (certification design 7.1).
    // Version 5 adds `assistant.seller-assistant.use` (seller assistant phase 0).
    // Version 6 offers stock and prices as additions (not Cost).
    seedVersion: 6,
    nameKey: 'identity.role.catalogue-stock',
    permissionKeys: [
      'catalog.own-product.view',
      'catalog.own-product.edit',
      'certification.own-certificate.view',
      'assistant.seller-assistant.use',
    ],
    additions: [
      { key: 'inventory.stock.view', revision: TEAM_ACCESS_1 },
      { key: 'inventory.stock.edit', revision: TEAM_ACCESS_1 },
      { key: 'pricing.price.view', revision: TEAM_ACCESS_1 },
      { key: 'pricing.price.edit', revision: TEAM_ACCESS_1 },
    ],
  },
  {
    // Answers customers, handles returns.
    scope: 'seller',
    kind: 'default',
    seedCode: 'customer-service',
    // Version 3 offers orders (read and note), customers and reviews as additions.
    seedVersion: 3,
    nameKey: 'identity.role.customer-service',
    permissionKeys: ['catalog.own-product.view'],
    additions: [
      { key: 'ordering.seller-order.view', revision: TEAM_ACCESS_1 },
      { key: 'ordering.seller-order.note', revision: TEAM_ACCESS_1 },
      { key: 'customers.seller-customers.view', revision: TEAM_ACCESS_1 },
      { key: 'reviews.seller.view', revision: TEAM_ACCESS_1 },
      { key: 'reviews.seller.reply', revision: TEAM_ACCESS_1 },
      { key: 'reviews.seller.report', revision: TEAM_ACCESS_1 },
    ],
  },
  {
    // Reads earnings, statements and invoices.
    scope: 'seller',
    kind: 'default',
    seedCode: 'bookkeeper',
    // Version 2 (BUG-026): read-only, as commission-payouts design (earnings keys) and ordering
    // design 5.6 propose: the shop's earnings (ledger, commission per line, balance, payouts) and
    // its orders. No write key; no payout account key (protected, R11).
    // Version 3 offers the export of the store's reports as an addition.
    seedVersion: 3,
    nameKey: 'identity.role.bookkeeper',
    permissionKeys: ['commission-payouts.earnings.view', 'ordering.seller-order.view'],
    additions: [{ key: 'reporting.seller-report.export', revision: TEAM_ACCESS_1 }],
  },
];
