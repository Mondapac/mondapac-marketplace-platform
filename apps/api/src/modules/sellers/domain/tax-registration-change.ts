import { TAX_AMENDMENTS } from './tax-registration';

// What an admin's change of a tax registration is made of (ADR-0073 decision 10; tax section PR 0.5).

/** An amendment of the periods, or the confirmation of an answer as it stands. */
export const TAX_CHANGE_KINDS = [...TAX_AMENDMENTS, 'confirm'] as const;
export type TaxChangeKind = (typeof TAX_CHANGE_KINDS)[number];

/** How an evidence file is kept: a PDF as received, a picture always written again as a JPEG. */
export const TAX_EVIDENCE_TYPES = ['application/pdf', 'image/jpeg'] as const;
export type TaxEvidenceType = (typeof TAX_EVIDENCE_TYPES)[number];
