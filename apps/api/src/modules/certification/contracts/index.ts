// Public contracts of the certification module (ADR-0008): event types and the facade interface.
// Other modules may import only what this file exports, through ../index.ts.
export type { ClaimTermMatch } from '../domain/claim-text-matcher';
export type {
  BadgeData,
  CertificationTypeCode,
  ClaimDecision,
  ClaimQuery,
  ClaimReason,
} from '../domain/claim-types';
export {
  CERTIFICATION_FACADE,
  type CandidateClaimTerms,
  type CategoryReferencedByPolicy,
  type CertificationFacade,
  type CertificationTypeView,
  type CertificationUnavailable,
  type CertificationValidationFailed,
  type ClaimTextInput,
  type RetiredCategoriesFlagged,
  type SellerCertificateOverviewRow,
  type SellerValidCertificateTypesRow,
  type TypeLanguageAdded,
} from './certification.facade';
export {
  CERTIFICATION_OWN_CERTIFICATE_VIEW,
  CERTIFICATION_TYPE_EDIT,
  CERTIFICATION_PERMISSIONS,
  CERTIFICATION_PRODUCT_CERTIFICATE_VIEW,
  CERTIFICATION_SELLER_CERTIFICATE_REVIEW,
  CERTIFICATION_SELLER_CERTIFICATE_VIEW,
} from './permissions';
export { CERTIFICATION_AUDIT_ACTIONS } from '../domain/audit';
export {
  CERTIFICATION_EVENTS,
  // Consumed by catalog's tag re-evaluation and warnings (catalog design 5.5, 9.5; slices 12, 14
  // and 15).
  ClaimPolicyChanged,
  ProductCertificationApproved,
  ProductCertificationCoverageChanged,
  ProductCertificationExpired,
  ProductCertificationExpiryWarningDue,
  ProductCertificationRevoked,
  ProductCertificationSuspended,
  SellerCertificationApproved,
  SellerCertificationExpired,
  SellerCertificationIssuerConfirmed,
  SellerCertificationRevoked,
  // Consumed by notifications' admin review notice (package 3).
  SellerCertificationSubmitted,
  // Consumed by notifications' seller notices (package 4).
  ISSUER_REQUEST_OUTCOME_VALUES,
  IssuerRequestAnswered,
  SellerCertificationChangesRequested,
  SellerCertificationDeclined,
  SellerCertificationExpiryWarningDue,
  // Multi-culture package 3a (ADR-0048 security review M3): a derecognised issuer ends every
  // certificate naming it, so sellers demotes certified memberships and search re-indexes; a
  // deactivated type re-indexes too.
  ISSUER_DEACTIVATION_FORMS,
  IssuerDeactivated,
  CertificationTypeDeactivated,
} from '../domain/events';
// The port `catalog` implements for certification (design 8.2, request C-3).
export {
  CATALOG_REFERENCES,
  MAX_CATALOG_REFERENCE_IDS,
  type CatalogReferences,
} from './catalog-references';
export {
  CERTIFICATION_WORK_QUEUE_FACADE,
  type CertificationWorkQueueFacade,
  type ExpiringCertificates,
  type CertificatesEnding,
  type ExpiringCertificatesQuery,
} from './certification-work-queue.facade';

export {
  CERTIFICATION_SELLER_DRAFTS_FACADE,
  type CertificationSellerDraftsFacade,
  type SellerCertificateDraftWork,
} from './certification-seller-drafts.facade';

export * from './certification-fixed-lists';
