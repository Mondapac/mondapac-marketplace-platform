import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import type { AgentAccessReader } from '../../application/ports/agent-access.reader';
import { isAgentAccessState, type AgentAccessStateCode } from '../../domain/agent-access';

/**
 * {@link AgentAccessReader} on `identity.agent_access` (ADR-0045 decision 5): one statement
 * through `PrismaService.tx(market)`, `marketId` at the top level of `where`, on the primary key.
 * A stored state outside the closed list is a malformed row and throws (the caller fails closed).
 */
export class PrismaAgentAccessReader implements AgentAccessReader {
  constructor(private readonly prisma: PrismaService) {}

  async stateOf(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<AgentAccessStateCode | null> {
    const row = await this.prisma.tx(market).identityAgentAccess.findFirst({
      where: { marketId: market.marketId, accountId },
      select: { state: true },
    });
    if (row === null) return null;
    if (!isAgentAccessState(row.state)) {
      throw new Error('identity.agent_access: a stored state is malformed');
    }
    return row.state;
  }
}
