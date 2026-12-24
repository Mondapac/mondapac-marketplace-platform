import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { LiveAdminCheck, StepUpProofConsumer } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { MembershipsRepository } from './ports/memberships.repository';
import type { MarketFacts } from './ports/market-facts';
import type { PlanBuilderRepository } from './ports/plan-builder.repository';
import type { SellerDirectory } from './ports/seller-directory';

/** What every memberships use case may need; one object built from the same ports. */
export interface MembershipsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly memberships: MembershipsRepository;
  readonly planBuilder: PlanBuilderRepository;
  readonly marketFacts: MarketFacts;
  readonly sellers: SellerDirectory;
  readonly audit: AuditWriter;
  readonly stepUp: StepUpProofConsumer;
  /** Whether the admin of a page preview still may read the plans. */
  readonly liveAdmin: LiveAdminCheck;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}
