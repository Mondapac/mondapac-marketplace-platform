import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

/** Why identity did not issue an agent invitation, as agents answers it. */
export type AgentInvitationRefusal =
  | { readonly code: 'validation.failed' }
  | { readonly code: 'account.exists' }
  | { readonly code: 'invitation.already-pending' }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'access.denied' };

/**
 * identity's agent invitations, as agents needs them (adapter over identity's
 * `AgentInvitationsFacade`). The caller's context goes through unchanged.
 */
export interface AgentInvitations {
  /** Minutes an agent invitation lasts in the Market, or null when it cannot be read. */
  lifetimeMinutes(context: CallContext): Promise<number | null>;
  issue(
    context: CallContext,
    input: {
      readonly invitationId: Id<'Invitation'>;
      readonly email: string;
      readonly origin: string;
    },
  ): Promise<Result<void, AgentInvitationRefusal>>;
  /** Whether the invitation is revoked now or was no longer pending (accepted, revoked, gone). */
  revoke(context: CallContext, invitationId: Id<'Invitation'>): Promise<boolean>;
}

/** Nest token of the {@link AgentInvitations}. */
export const AGENT_INVITATIONS = Symbol('AGENT_INVITATIONS');

/**
 * identity's normalisation of an email address (trimmed, NFC, lower-cased), or null when identity
 * would refuse it: the value the email HMAC is made of.
 */
export interface EmailNormaliser {
  normalise(raw: unknown): string | null;
}

/** Nest token of the {@link EmailNormaliser}. */
export const EMAIL_NORMALISER = Symbol('EMAIL_NORMALISER');
