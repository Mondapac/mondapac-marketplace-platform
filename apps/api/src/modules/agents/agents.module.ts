import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import {
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { IdentityModule } from '../identity';
import { SellersModule } from '../sellers';
import { SettingsModule } from '../settings';
import type { AgentsDependencies } from './application/agents-dependencies';
import {
  AGENT_IDENTIFIER_CHECK,
  AGENT_IDENTIFIER_SEALER,
} from './application/ports/agent-identifiers';
import { AGENT_INVITATIONS, EMAIL_NORMALISER } from './application/ports/agent-invitations';
import { AGENT_JOIN } from './application/ports/agent-join';
import { AGENT_REPOSITORY } from './application/ports/agent.repository';
import { AGENTS_SETTINGS } from './application/ports/agents-settings';
import { JOIN_CODE_SECRETS } from './application/ports/join-code-secrets';
import { JOIN_CODE_REPOSITORY } from './application/ports/join-code.repository';
import { CompleteAgentJoin } from './application/use-cases/complete-agent-join.use-case';
import { IssueJoinCode } from './application/use-cases/issue-join-code.use-case';
import { RedeemAgentJoin } from './application/use-cases/redeem-agent-join.use-case';
import { StartAgentJoin } from './application/use-cases/start-agent-join.use-case';
import { RevokeJoinCode } from './application/use-cases/revoke-join-code.use-case';
import { AGENTS_PERMISSIONS } from './contracts/permissions';
import { AGENTS_STEP_UP_ACTIONS } from './contracts/step-up';
import { AGENTS_AUDIT_ACTIONS } from './domain/audit';
import { AGENTS_EVENTS } from './domain/events';
import { agentsProviders } from './infrastructure/agents-providers';
import { AdminJoinCodesController } from './presentation/admin-join-codes.controller';
import { AgentJoinController } from './presentation/agent-join.controller';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: AgentsDependencies) => U;

const PORTS: readonly [keyof AgentsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['joinCodes', JOIN_CODE_REPOSITORY],
  ['agents', AGENT_REPOSITORY],
  ['secrets', JOIN_CODE_SECRETS],
  ['invitations', AGENT_INVITATIONS],
  ['join', AGENT_JOIN],
  ['identifiers', AGENT_IDENTIFIER_CHECK],
  ['sealer', AGENT_IDENTIFIER_SEALER],
  ['emails', EMAIL_NORMALISER],
  ['settings', AGENTS_SETTINGS],
  ['outbox', OUTBOX_WRITER],
  ['audit', AUDIT_WRITER],
  ['stepUp', STEP_UP_CONSUMER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** Every agents use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as AgentsDependencies,
      ),
  };
}

/**
 * Agents, the marketer hub (ADR-0045; data design docs/design/data/agents.md). Phase 2 B1, part
 * 3a: the join codes. A senior admin issues a code for one email (with a fresh two-step code) and
 * identity sends the agent invitation with it; an admin revokes a code and its invitation. Codes
 * and emails are stored only as HMACs under the agents key ring. Part 3b: the join. With the link
 * and the code, the agent's account is opened by identity, the code redeemed and the agents row
 * written with the business identifier (sellers' Market schemes) sealed under the agent account's
 * data key; `agents.agent-joined.v1` goes through agents' outbox; an interrupted join is finished
 * with `POST agents/me/redeem`. agents reads identity (agent invitations and the join), sellers
 * (the identifier check) and settings (the Agents settings) through their facades only. No AI
 * tools and no Stripe (decision 1).
 */
@Module({
  imports: [IdentityModule, SellersModule, SettingsModule],
  controllers: [AdminJoinCodesController, AgentJoinController],
  providers: [
    PersistenceModule.auditWriterFor('agents'),
    PersistenceModule.outboxWriterFor('agents'),
    registerAuditActions('agents', AGENTS_AUDIT_ACTIONS),
    registerEvents('agents', AGENTS_EVENTS),
    registerPermissions('agents', AGENTS_PERMISSIONS),
    registerStepUpActions('agents', AGENTS_STEP_UP_ACTIONS),
    ...agentsProviders,
    ...[IssueJoinCode, RevokeJoinCode, StartAgentJoin, CompleteAgentJoin, RedeemAgentJoin].map(
      (type) => useCaseProvider(type as UseCaseClass<unknown>),
    ),
  ],
})
export class AgentsModule {}
