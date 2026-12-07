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
 */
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
    seedVersion: 7,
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
    seedVersion: 2,
    nameKey: 'identity.role.order-fulfilment',
    permissionKeys: [
      'ordering.seller-order.view',
      'ordering.seller-order.mark-ready',
      'ordering.seller-order.confirm-pickup',
      'ordering.seller-order.mark-delivered',
      'ordering.seller-order.note',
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
    seedVersion: 5,
    nameKey: 'identity.role.catalogue-stock',
    permissionKeys: [
      'catalog.own-product.view',
      'catalog.own-product.edit',
      'certification.own-certificate.view',
      'assistant.seller-assistant.use',
    ],
  },
  {
    // Answers customers, handles returns.
    scope: 'seller',
    kind: 'default',
    seedCode: 'customer-service',
    seedVersion: 2,
    nameKey: 'identity.role.customer-service',
    permissionKeys: ['catalog.own-product.view'],
  },
  {
    // Reads earnings, statements and invoices.
    scope: 'seller',
    kind: 'default',
    seedCode: 'bookkeeper',
    // Version 2 (BUG-026): read-only, as commission-payouts design (earnings keys) and ordering
    // design 5.6 propose: the shop's earnings (ledger, commission per line, balance, payouts) and
    // its orders. No write key; no payout account key (protected, R11).
    seedVersion: 2,
    nameKey: 'identity.role.bookkeeper',
    permissionKeys: ['commission-payouts.earnings.view', 'ordering.seller-order.view'],
  },
];
