import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { LiveAdminCheck, StepUpProofConsumer } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { MembersRepository } from './ports/members.repository';
import type { MembershipsRepository } from './ports/memberships.repository';
import type { MarketFacts } from './ports/market-facts';
import type { PlanBuilderRepository } from './ports/plan-builder.repository';
import type { PurchaseFacts } from './ports/purchase-facts';
import type { SellerDirectory } from './ports/seller-directory';

/** What an evaluation of a member needs. */
export type EvaluationDependencies = Pick<
  MembershipsDependencies,
  'unitOfWork' | 'planBuilder' | 'members' | 'purchases' | 'marketFacts' | 'ids' | 'clock'
>;

/** What every memberships use case may need; one object built from the same ports. */
export interface MembershipsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly memberships: MembershipsRepository;
  readonly planBuilder: PlanBuilderRepository;
  readonly members: MembersRepository;
  readonly purchases: PurchaseFacts;
  readonly marketFacts: MarketFacts;
  readonly sellers: SellerDirectory;
  readonly audit: AuditWriter;
  readonly stepUp: StepUpProofConsumer;
  /** Whether the admin of a page preview still may read the plans. */
  readonly liveAdmin: LiveAdminCheck;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}
