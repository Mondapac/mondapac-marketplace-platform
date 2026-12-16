import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { AgentIdentifierCheck, AgentIdentifierSealer } from './ports/agent-identifiers';
import type { AgentInvitations, EmailNormaliser } from './ports/agent-invitations';
import type { AgentJoin } from './ports/agent-join';
import type { AgentRepository } from './ports/agent.repository';
import type { AgentsSettingsReader } from './ports/agents-settings';
import type { JoinCodeSecrets } from './ports/join-code-secrets';
import type { JoinCodeRepository } from './ports/join-code.repository';

/** What every agents use case may need; one object built from the same ports. */
export interface AgentsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly joinCodes: JoinCodeRepository;
  readonly agents: AgentRepository;
  readonly secrets: JoinCodeSecrets;
  readonly invitations: AgentInvitations;
  readonly join: AgentJoin;
  readonly identifiers: AgentIdentifierCheck;
  readonly sealer: AgentIdentifierSealer;
  readonly emails: EmailNormaliser;
  readonly settings: AgentsSettingsReader;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly stepUp: StepUpProofConsumer;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}
