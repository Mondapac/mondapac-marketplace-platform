/**
 * The access states of an agent account (ADR-0045 decision 5): held by identity in
 * `identity.agent_access`, read on every sign-in and request. `suspended` ends the agent's sessions
 * and refuses every agent route; the agents module asks identity to change it and keeps no copy.
 */
export const AGENT_ACCESS_STATES = ['active', 'suspended'] as const;
export type AgentAccessStateCode = (typeof AGENT_ACCESS_STATES)[number];

/** Whether a stored value is one of {@link AGENT_ACCESS_STATES}. */
export function isAgentAccessState(value: unknown): value is AgentAccessStateCode {
  return (AGENT_ACCESS_STATES as readonly unknown[]).includes(value);
}
