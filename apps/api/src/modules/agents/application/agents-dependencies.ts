import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { AgentInvitations, EmailNormaliser } from './ports/agent-invitations';
import type { AgentsSettingsReader } from './ports/agents-settings';
import type { JoinCodeSecrets } from './ports/join-code-secrets';
import type { JoinCodeRepository } from './ports/join-code.repository';

/** What every agents use case may need; one object built from the same ports. */
export interface AgentsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly joinCodes: JoinCodeRepository;
  readonly secrets: JoinCodeSecrets;
  readonly invitations: AgentInvitations;
  readonly emails: EmailNormaliser;
  readonly settings: AgentsSettingsReader;
  readonly audit: AuditWriter;
  readonly stepUp: StepUpProofConsumer;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}
