import type { FactoryProvider } from '@nestjs/common';
import type { AppConfig } from '../../../platform/config/app-config';
import { APP_CONFIG } from '../../../platform/config/config.module';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { IDENTITY_AGENT_INVITATIONS, type AgentInvitationsFacade } from '../../identity';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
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
import { IdentityAgentInvitations, identityEmailNormaliser } from './identity-agent-invitations';
import { PrismaJoinCodeRepository } from './prisma-join-code.repository';
import { SettingsAgentsSettings } from './settings-agents-settings';

/** Binds the ports of agents. Only this layer may reach `PrismaService`, identity and settings. */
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
];
