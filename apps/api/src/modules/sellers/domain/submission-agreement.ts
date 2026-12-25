import type { Id } from '@mondapac/shared-kernel';

// What the seller ticked when they sent the application (VER-11; seller sign-up journey PR 0.5b):
// the Seller terms and the licence statement, which `legal` records, and that the details are true,
// which belongs to the application itself and so is part of the revision.

/**
 * The sentence beside the tick, as the seller reads it. Changing the words needs a new version: a
 * revision keeps the number it was sent with. `submission-agreement.spec.ts` pins both.
 */
export const DETAILS_STATEMENT = {
  versionNo: 1,
  text: 'These details are true.',
} as const;

/** The agreement a revision was submitted with; the submitting member is the revision's author. */
export interface SubmissionAgreement {
  /** Plain ids of `legal.seller_acceptances`, exactly one per document. */
  readonly sellerTermsAcceptanceId: Id<'SellerAcceptance'>;
  readonly licenceStatementAcceptanceId: Id<'SellerAcceptance'>;
  /** The version of {@link DETAILS_STATEMENT} the seller ticked. */
  readonly detailsStatementVersionNo: number;
}
