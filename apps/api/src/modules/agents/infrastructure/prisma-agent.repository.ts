import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { AgentExistsError, type AgentRepository } from '../application/ports/agent.repository';
import type { AgentRecord } from '../domain/agent';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** The unique keys of one agent per account and one per join code (data design 2.2). */
const AGENT_KEYS: ReadonlySet<string> = new Set([
  'agents_market_id_account_id_key',
  'agents_market_id_joined_via_code_id_key',
  'agents_pkey',
]);

/** {@link AgentRepository} on `agents.agents`, scoped by `marketId` in every `where`. */
export class PrismaAgentRepository implements AgentRepository {
  constructor(private readonly prisma: PrismaService) {}

  async existsForAccount(market: MarketContext, accountId: Id<'Account'>): Promise<boolean> {
    const row = await this.prisma.tx(market).agentsAgent.findFirst({
      where: { marketId: market.marketId, accountId },
      select: { agentId: true },
    });
    return row !== null;
  }

  async add(market: MarketContext, agent: AgentRecord): Promise<void> {
    const at = toDate(agent.createdAt);
    try {
      await this.prisma.tx(market).agentsAgent.create({
        data: {
          agentId: agent.agentId,
          marketId: market.marketId,
          tenantId: market.tenantId,
          accountId: agent.accountId,
          displayName: agent.displayName,
          identifierScheme: agent.identifier.scheme,
          identifierSealed: agent.identifier.sealed,
          identifierHmac: Uint8Array.from(agent.identifier.hmac),
          hmacKeyId: agent.identifier.hmacKeyId,
          taxRegistered: agent.taxRegistered,
          timeZone: agent.timeZone,
          joinedViaCodeId: agent.joinedViaCodeId,
          version: 1,
          createdAt: at,
          updatedAt: at,
        },
        select: { agentId: true },
      });
    } catch (error) {
      const violated = this.prisma.violatedConstraint(error);
      if (violated !== null && AGENT_KEYS.has(violated)) throw new AgentExistsError();
      throw error;
    }
  }
}
