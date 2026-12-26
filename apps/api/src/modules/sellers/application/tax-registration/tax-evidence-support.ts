import { parseId } from '@mondapac/shared-kernel';
import type { Clock, Id, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AccessUnavailable, SellersUnavailable } from '../draft/draft-support';
import type { FileNotFound } from '../draft/draft-view';
import type { SellerFileRepository } from '../ports/seller-file.repository';
import type {
  TaxEvidenceFile,
  TaxEvidenceIntake,
  TaxEvidenceRepository,
  TaxEvidenceVault,
} from '../ports/tax-evidence';

// What the three use cases of an evidence file share (ADR-0073 decision 10.4).

export interface TaxEvidenceDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly files: SellerFileRepository;
  readonly taxEvidence: TaxEvidenceRepository;
  readonly taxEvidenceVault: TaxEvidenceVault;
  readonly taxEvidenceIntake: TaxEvidenceIntake;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export type EvidenceFailure =
  | FileNotFound
  | AccessUnavailable
  | SellersUnavailable
  | { readonly code: 'access.denied' }
  | { readonly code: 'tax.evidence-not-found' };

/** What the audit rows say of a file: never its name or content. */
export const snapshotOf = (file: Pick<TaxEvidenceFile, 'id' | 'mediaType' | 'byteSize'>) => ({
  evidenceId: file.id,
  fileType: file.mediaType === 'application/pdf' ? ('pdf' as const) : ('jpeg' as const),
  byteSize: file.byteSize,
});

export interface TaxEvidenceFileInput {
  readonly sellerId?: unknown;
  readonly evidenceId?: unknown;
}

export const evidenceIdOf = (raw: unknown): Id<'TaxEvidenceFile'> | null => {
  const parsed = typeof raw === 'string' ? parseId<'TaxEvidenceFile'>(raw) : null;
  return parsed?.ok === true ? parsed.value : null;
};
