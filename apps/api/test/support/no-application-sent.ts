import type { INestApplication } from '@nestjs/common';
import {
  BUSINESS_FILE_REVISION_REPOSITORY,
  type BusinessFileRevisionRepository,
} from '../../src/modules/sellers/application/ports/business-file-revision.repository';

/**
 * For an app without a database: every seller has sent no application. Drafting before approval
 * (ADR-0071) reads that of a pending seller before it refuses. Answers how to undo it.
 */
export function noApplicationSent(app: INestApplication): () => void {
  const revisions = app.get<BusinessFileRevisionRepository>(BUSINESS_FILE_REVISION_REPOSITORY, {
    strict: false,
  });
  const reads = [
    jest.spyOn(revisions, 'findApproved').mockResolvedValue(null),
    jest.spyOn(revisions, 'findLatest').mockResolvedValue(null),
  ];
  return () => reads.forEach((read) => read.mockRestore());
}
