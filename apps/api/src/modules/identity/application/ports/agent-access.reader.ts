import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { AgentAccessStateCode } from '../../domain/agent-access';

/**
 * The access state of an agent account (ADR-0045 decision 5), read in the caller's open unit
 * (read-only where it only reads). Null when the account has no `agent_access` row: an agent
 * without one is refused everywhere (fail closed). The row at the join is written through
 * `AgentAccessWriter` (agents phase 2 B1); suspend and reinstate come with phase 2 B.
 */
export interface AgentAccessReader {
  stateOf(market: MarketContext, accountId: Id<'Account'>): Promise<AgentAccessStateCode | null>;
}

export const AGENT_ACCESS_READER = Symbol('AGENT_ACCESS_READER');
