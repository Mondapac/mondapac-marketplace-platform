import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';

/**
 * An agent joined (ADR-0045 decision 3; data design 3; agents phase 2 B1, part 3b): the agents row
 * of a new agent account was written, by the join or by `POST agents/me/redeem`. The aggregate is
 * the agent (its `agent_id`), version 1. Ids only (ADR-0045 data design 3): the account and the
 * join code; never a name, an address, a rate or the business identifier. The Market is on the
 * envelope. No consumer yet.
 */
export const AgentJoined = defineEvent({
  type: 'agents.agent-joined.v1',
  aggregateType: 'agent',
  payload: {
    accountId: eventField.id(),
    codeId: eventField.id(),
  },
});

/** Every event type agents publishes, registered with the event catalogue at boot. */
export const AGENTS_EVENTS: readonly EventDefinition[] = [AgentJoined];
