import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import { parseEmailAddress } from '../domain/email-address';
import type { AgentInvitationLifetimeFailure } from '../application/use-cases/agent-invitation-lifetime.use-case';
import type {
  IssueAgentInvitationFailure,
  IssueAgentInvitationOutput,
} from '../application/use-cases/issue-agent-invitation.use-case';
import type { RevokeAgentInvitationFailure } from '../application/use-cases/revoke-agent-invitation.use-case';

export type {
  AgentInvitationLifetimeFailure,
  IssueAgentInvitationFailure,
  IssueAgentInvitationOutput,
  RevokeAgentInvitationFailure,
};

/**
 * What the agents module asks of identity about agent invitations (ADR-0045 decision 3; agents
 * phase 2 B1, part 3a). Every method carries the caller's `CallContext` unchanged and is gated by
 * `agents.codes.issue`; the agents module calls them only with its join code, never on its own.
 * The address is personal data: identity never logs or audits it.
 */
export interface AgentInvitationsFacade {
  /** How long an agent invitation of the Market lasts, in minutes. */
  invitationLifetimeMinutes(
    context: CallContext,
  ): Promise<Result<number, AgentInvitationLifetimeFailure | AccessDenied>>;

  /**
   * Issues the agent invitation of a stored join code, with the id stored on that code. Its mail
   * goes to the agent portal's acceptance page once the unit commits.
   */
  issue(
    context: CallContext,
    input: {
      readonly invitationId: Id<'Invitation'>;
      readonly email: string;
      readonly origin: string;
    },
  ): Promise<Result<IssueAgentInvitationOutput, IssueAgentInvitationFailure | AccessDenied>>;

  /** Revokes the pending agent invitation of a join code. */
  revoke(
    context: CallContext,
    invitationId: Id<'Invitation'>,
  ): Promise<Result<void, RevokeAgentInvitationFailure | AccessDenied>>;
}

/** Nest token of the {@link AgentInvitationsFacade}. */
export const IDENTITY_AGENT_INVITATIONS = Symbol('IDENTITY_AGENT_INVITATIONS');

/**
 * An email address as identity normalises it (trimmed, NFC, lower-cased), or null when it is not
 * one identity accepts. The agents module keys its email HMAC on this value, so its lookup and
 * identity's account email always agree. A pure function; never logs.
 */
export function normalisedEmailAddress(raw: unknown): string | null {
  const parsed = parseEmailAddress(raw);
  return parsed.ok ? parsed.value.normalized : null;
}
