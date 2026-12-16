import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { AgentRecord } from '../../domain/agent';

/**
 * The agents rows (data design 2.2). Every method runs in the caller's open unit and scopes by the
 * Market. The identifier passes only sealed and as an HMAC.
 */
export interface AgentRepository {
  /** Whether the account has an agents row in this Market. */
  existsForAccount(market: MarketContext, accountId: Id<'Account'>): Promise<boolean>;

  /**
   * Inserts a new agent row. A second row of the same account or the same code throws
   * {@link AgentExistsError}, which aborts the unit.
   */
  add(market: MarketContext, agent: AgentRecord): Promise<void>;
}

/** Nest token of the {@link AgentRepository}. */
export const AGENT_REPOSITORY = Symbol('AGENT_REPOSITORY');

/** The account or the join code already has an agents row (one of the unique keys). */
export class AgentExistsError extends Error {
  override readonly name = 'AgentExistsError';
  constructor() {
    super('agents: this account or join code already has an agent');
  }
}
