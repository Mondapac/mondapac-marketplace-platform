// Public contracts of the legal module (ADR-0008): the facades, their tokens and the permission
// catalogue, and the events (consent changed: account and channel only). Every customer use case is `own-resources`; the admin's read of one customer's
// consent holds `legal.customer-consent.view`, and the Seller Owner's acceptance of the seller documents
// `legal.seller-terms.accept`. Other modules may import only what this file
// exports, through ../index.ts.
export { LEGAL_FACADE, type LegalFacade } from './legal.facade';
export {
  CUSTOMER_CONSENT_FACADE,
  type AdminConsentChange,
  type AdminConsentHistoryRequest,
  type AdminConsentState,
  type AdminCustomerConsent,
  type CustomerConsentFacade,
  type CustomerConsentFailure,
} from './customer-consent.facade';
export {
  BUYER_TERMS_FACADE,
  type BuyerTermsAgreement,
  type BuyerTermsChange,
  type BuyerTermsFacade,
} from './buyer-terms.facade';
export {
  SELLER_ACCEPTANCE_FACADE,
  type AcceptedVersions,
  type AcceptSellerDocumentsFailure,
  type CurrentSellerDocuments,
  type SellerAcceptance,
  type SellerAcceptanceFacade,
  type SellerAcceptances,
} from './seller-acceptance.facade';
export {
  LEGAL_PAGE_VERSIONS,
  type LegalPageVersion,
  type LegalPageVersionHistory,
  type LegalPageVersions,
  type LegalPageVersionsRegistry,
} from './legal-page-versions';
export {
  LEGAL_CUSTOMER_CONSENT_VIEW,
  LEGAL_PERMISSIONS,
  LEGAL_SELLER_ACCEPTANCE_VIEW,
  LEGAL_SELLER_TERMS_ACCEPT,
} from './permissions';
export {
  EMAIL_KINDS,
  MARKETING_CHANNELS,
  PUSH_CHOICE,
  type EmailKind,
} from '../domain/marketing-consent';
export { MarketingConsentChanged } from '../domain/events';
