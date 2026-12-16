import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import {
  AgentAccessPopulationError,
  type AgentAccessWriter,
} from '../../application/ports/agent-access.writer';

/**
 * {@link AgentAccessWriter} on `identity.agent_access` (ADR-0045 decision 5): single statements
 * through `PrismaService.tx(market)`, `marketId` at the top level of `where`. The stored account's
 * population and status are read in the same unit before the write; anything but an active agent
 * account throws and writes nothing.
 */
export class PrismaAgentAccessWriter implements AgentAccessWriter {
  constructor(private readonly prisma: PrismaService) {}

  async grant(
    market: MarketContext,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void> {
    const account = await this.prisma.tx(market).identityAccount.findFirst({
      where: { marketId: market.marketId, id: accountId },
      select: { population: true, status: true },
    });
    if (account?.population !== 'agent' || account.status !== 'active') {
      throw new AgentAccessPopulationError();
    }
    const at = new Date(now.epochMilliseconds);
    await this.prisma.tx(market).identityAgentAccess.create({
      data: {
        accountId,
        marketId: market.marketId,
        tenantId: market.tenantId,
        state: 'active',
        stateChangedAt: at,
        version: 1,
        createdAt: at,
      },
      select: { accountId: true },
    });
  }
}
