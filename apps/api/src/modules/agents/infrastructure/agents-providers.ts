import type { FactoryProvider } from '@nestjs/common';
import type { AppConfig } from '../../../platform/config/app-config';
import { APP_CONFIG } from '../../../platform/config/config.module';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { IDENTITY_AGENT_INVITATIONS, type AgentInvitationsFacade } from '../../identity';
// A restricted contract of identity (not on its index): only this file and the join adapter.
import {
  IDENTITY_AGENT_JOIN,
  type AgentJoinFacade,
} from '../../identity/contracts/agent-join.facade';
import { SELLERS_BUSINESS_IDENTIFIER_CHECK, type BusinessIdentifierCheck } from '../../sellers';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import {
  SUBJECT_KEY_SERVICE,
  type SubjectKeyService,
} from '../../../platform/subject-keys/subject-key-service';
import {
  AGENT_IDENTIFIER_CHECK,
  AGENT_IDENTIFIER_SEALER,
  type AgentIdentifierCheck,
  type AgentIdentifierSealer,
} from '../application/ports/agent-identifiers';
import { AGENT_JOIN, type AgentJoin } from '../application/ports/agent-join';
import { AGENT_REPOSITORY, type AgentRepository } from '../application/ports/agent.repository';
import {
  AGENT_INVITATIONS,
  EMAIL_NORMALISER,
  type AgentInvitations,
  type EmailNormaliser,
} from '../application/ports/agent-invitations';
import { AGENTS_SETTINGS, type AgentsSettingsReader } from '../application/ports/agents-settings';
import { JOIN_CODE_SECRETS, type JoinCodeSecrets } from '../application/ports/join-code-secrets';
import {
  JOIN_CODE_REPOSITORY,
  type JoinCodeRepository,
} from '../application/ports/join-code.repository';
import { HmacJoinCodeSecrets } from './hmac-join-code-secrets';
import { IdentityAgentJoin } from './identity-agent-join';
import { PrismaAgentRepository } from './prisma-agent.repository';
import { SellersAgentIdentifierCheck } from './sellers-agent-identifier-check';
import { SubjectKeyAgentIdentifierSealer } from './subject-key-agent-identifier-sealer';
import { IdentityAgentInvitations, identityEmailNormaliser } from './identity-agent-invitations';
import { PrismaJoinCodeRepository } from './prisma-join-code.repository';
import { SettingsAgentsSettings } from './settings-agents-settings';

/**
 * Binds the ports of agents. Only this layer may reach `PrismaService`, the subject keys, identity,
 * sellers and settings.
 */
export const agentsProviders: readonly FactoryProvider[] = [
  {
    provide: JOIN_CODE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): JoinCodeRepository => new PrismaJoinCodeRepository(prisma),
  },
  {
    provide: JOIN_CODE_SECRETS,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): JoinCodeSecrets =>
      new HmacJoinCodeSecrets(config.agentsHmac.keys, config.agentsHmac.currentVersion),
  },
  {
    provide: AGENT_INVITATIONS,
    inject: [IDENTITY_AGENT_INVITATIONS],
    useFactory: (identity: AgentInvitationsFacade): AgentInvitations =>
      new IdentityAgentInvitations(identity),
  },
  {
    provide: EMAIL_NORMALISER,
    useFactory: (): EmailNormaliser => identityEmailNormaliser,
  },
  {
    provide: AGENTS_SETTINGS,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): AgentsSettingsReader =>
      new SettingsAgentsSettings(settings),
  },
  {
    provide: AGENT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AgentRepository => new PrismaAgentRepository(prisma),
  },
  {
    provide: AGENT_JOIN,
    inject: [IDENTITY_AGENT_JOIN],
    useFactory: (identity: AgentJoinFacade): AgentJoin => new IdentityAgentJoin(identity),
  },
  {
    provide: AGENT_IDENTIFIER_CHECK,
    inject: [SELLERS_BUSINESS_IDENTIFIER_CHECK],
    useFactory: (sellers: BusinessIdentifierCheck): AgentIdentifierCheck =>
      new SellersAgentIdentifierCheck(sellers),
  },
  {
    provide: AGENT_IDENTIFIER_SEALER,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService): AgentIdentifierSealer =>
      new SubjectKeyAgentIdentifierSealer(keys),
  },
];
