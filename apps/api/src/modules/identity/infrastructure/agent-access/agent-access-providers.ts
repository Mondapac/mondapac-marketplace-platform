import type { Provider } from '@nestjs/common';
import { PrismaService } from '../../../../platform/persistence/prisma.service';
import {
  AGENT_ACCESS_READER,
  type AgentAccessReader,
} from '../../application/ports/agent-access.reader';
import { PrismaAgentAccessReader } from './prisma-agent-access.reader';

/** The agent population's persistence of identity (ADR-0045 decision 5). */
export const agentAccessProviders: Provider[] = [
  {
    provide: AGENT_ACCESS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AgentAccessReader => new PrismaAgentAccessReader(prisma),
  },
];
