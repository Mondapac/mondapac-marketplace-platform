import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** The account named is not an active agent account: a bug of the caller, never a user's error. */
export class AgentAccessPopulationError extends Error {
  override readonly name = 'AgentAccessPopulationError';
  constructor() {
    super('identity.agent_access: only an agent account holds agent access');
  }
}

/**
 * The writes of `identity.agent_access` (ADR-0045 decision 5; agents phase 2 B1), in the caller's
 * open unit. Every write reads the stored account first and throws
 * {@link AgentAccessPopulationError} unless it is an active account of the population `agent`, so no customer, seller or
 * admin account ever gains a row that the agent routes would read.
 */
export interface AgentAccessWriter {
  /**
   * The row of a new agent account, `active`, version 1: written by the join, in the unit that
   * creates the account (the account must already be added in it).
   */
  grant(market: MarketContext, accountId: Id<'Account'>, now: Temporal.Instant): Promise<void>;
}

export const AGENT_ACCESS_WRITER = Symbol('AGENT_ACCESS_WRITER');
