import type { Provider } from '@nestjs/common';
import { PrismaService } from '../../../../platform/persistence/prisma.service';
import {
  AGENT_ACCESS_READER,
  type AgentAccessReader,
} from '../../application/ports/agent-access.reader';
import {
  AGENT_ACCESS_WRITER,
  type AgentAccessWriter,
} from '../../application/ports/agent-access.writer';
import { PrismaAgentAccessReader } from './prisma-agent-access.reader';
import { PrismaAgentAccessWriter } from './prisma-agent-access.writer';

/** The agent population's persistence of identity (ADR-0045 decision 5). */
export const agentAccessProviders: Provider[] = [
  {
    provide: AGENT_ACCESS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AgentAccessReader => new PrismaAgentAccessReader(prisma),
  },
  {
    provide: AGENT_ACCESS_WRITER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AgentAccessWriter => new PrismaAgentAccessWriter(prisma),
  },
];
