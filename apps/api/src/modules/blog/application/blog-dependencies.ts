import type { SheetWriter } from '../../../platform/list-export';
import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { ObjectStore } from '../../../platform/storage/object-store';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { BlogImageProcessor } from './ports/blog-image-processor';
import type { BlogLinks } from './ports/blog-links';
import type { BlogMediaStore } from './ports/blog-media.store';
import type { BlogPolicy } from './ports/blog-policy';
import type { BlogRepository } from './ports/blog.repository';

/** What every blog use case may need; one object built from the same ports. */
export interface BlogDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly posts: BlogRepository;
  readonly policy: BlogPolicy;
  readonly links: BlogLinks;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  readonly stepUp: StepUpProofConsumer;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  /** The blog media library (the picture rows). */
  readonly media: BlogMediaStore;
  readonly imageProcessor: BlogImageProcessor;
  /** The picture files. */
  readonly objectStore: ObjectStore;
  /** Writes the XLSX of a list export (the Tags list). */
  readonly sheetWriter: SheetWriter;
}
