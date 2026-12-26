import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of legal. Every customer use case is the customer's own
// (`own-resources`); the keys are the admin's read of one customer's marketing consent on the
// customer page, the Seller Owner's acceptance of the seller documents, and the admin's read of it.

/**
 * See one customer's marketing consent and every change of it, with its source, on the customer
 * page (customers management phase 2b). Read only: an admin never changes a customer's consent.
 */
export const LEGAL_CUSTOMER_CONSENT_VIEW = definePermission('legal', {
  key: 'legal.customer-consent.view',
  scope: 'platform',
  protected: false,
});

/**
 * Accept the Seller terms and the licence statement for the seller (VER-11). Seller scope,
 * protected: no custom role can hold it, so only the Seller Owner accepts. No default role lists it.
 */
export const LEGAL_SELLER_TERMS_ACCEPT = definePermission('legal', {
  key: 'legal.seller-terms.accept',
  scope: 'seller',
  protected: true,
});

/**
 * See which versions of the seller documents a seller accepted, when and by which member (VER-11).
 * Read only. The Onboarding and Compliance role holds it: the review page shows the record.
 */
export const LEGAL_SELLER_ACCEPTANCE_VIEW = definePermission('legal', {
  key: 'legal.seller-acceptance.view',
  scope: 'platform',
  protected: false,
});

export const LEGAL_PERMISSIONS = declarePermissions('legal', [
  LEGAL_CUSTOMER_CONSENT_VIEW,
  LEGAL_SELLER_ACCEPTANCE_VIEW,
  LEGAL_SELLER_TERMS_ACCEPT,
]);
