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
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { IdentityModule } from '../identity';
import { SettingsModule } from '../settings';
import type { AgentsDependencies } from './application/agents-dependencies';
import { AGENT_INVITATIONS, EMAIL_NORMALISER } from './application/ports/agent-invitations';
import { AGENTS_SETTINGS } from './application/ports/agents-settings';
import { JOIN_CODE_SECRETS } from './application/ports/join-code-secrets';
import { JOIN_CODE_REPOSITORY } from './application/ports/join-code.repository';
import { IssueJoinCode } from './application/use-cases/issue-join-code.use-case';
import { RevokeJoinCode } from './application/use-cases/revoke-join-code.use-case';
import { AGENTS_PERMISSIONS } from './contracts/permissions';
import { AGENTS_STEP_UP_ACTIONS } from './contracts/step-up';
import { AGENTS_AUDIT_ACTIONS } from './domain/audit';
import { agentsProviders } from './infrastructure/agents-providers';
import { AdminJoinCodesController } from './presentation/admin-join-codes.controller';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: AgentsDependencies) => U;

const PORTS: readonly [keyof AgentsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['joinCodes', JOIN_CODE_REPOSITORY],
  ['secrets', JOIN_CODE_SECRETS],
  ['invitations', AGENT_INVITATIONS],
  ['emails', EMAIL_NORMALISER],
  ['settings', AGENTS_SETTINGS],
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
 * and emails are stored only as HMACs under the agents key ring. agents reads identity (agent
 * invitations) and settings (the Agents settings) through their facades only, and publishes no
 * events yet (its outbox comes with the join, part 3b). No AI tools and no Stripe (decision 1).
 */
@Module({
  imports: [IdentityModule, SettingsModule],
  controllers: [AdminJoinCodesController],
  providers: [
    PersistenceModule.auditWriterFor('agents'),
    registerAuditActions('agents', AGENTS_AUDIT_ACTIONS),
    registerPermissions('agents', AGENTS_PERMISSIONS),
    registerStepUpActions('agents', AGENTS_STEP_UP_ACTIONS),
    ...agentsProviders,
    ...[IssueJoinCode, RevokeJoinCode].map((type) =>
      useCaseProvider(type as UseCaseClass<unknown>),
    ),
  ],
})
export class AgentsModule {}
