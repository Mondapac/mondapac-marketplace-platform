import { DocumentIntake } from '../../../platform/documents/document-intake';
import type { TaxEvidenceIntake } from '../application/ports/tax-evidence';

/** {@link TaxEvidenceIntake}: the platform's one intake for evidence papers, unchanged. */
export class ScanningTaxEvidenceIntake extends DocumentIntake implements TaxEvidenceIntake {}
