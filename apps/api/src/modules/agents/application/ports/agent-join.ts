import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';

/**
 * Why identity refused a step of the join, as agents answers it. `rejected` covers every cause
 * about the invitation (unknown, expired, accepted, revoked, another kind): the join route answers
 * all of them with the one `agents.code-rejected`. The other codes are about what the person typed
 * or a limit, and are answered as they are.
 */
export type AgentJoinRefusal =
  | { readonly code: 'rejected' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  | { readonly code: 'password.rejected'; readonly rule: string }
  | { readonly code: 'invitation.enrolment-expired' }
  | { readonly code: 'second-factor.invalid' }
  | { readonly code: 'second-factor.locked'; readonly retryAfterSeconds: number }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'request.busy' }
  | { readonly code: 'access.unavailable' };

/** The authenticator secret of the join, shown to the person; nothing is stored. */
export interface JoinEnrolment {
  readonly invitationId: Id<'Invitation'>;
  readonly secret: string;
  readonly otpauthUri: string;
  readonly tag: string;
  readonly expiresAt: Temporal.Instant;
}

/** The agent account identity opened. */
export interface JoinedAccount {
  readonly accountId: Id<'Account'>;
  readonly displayName: string;
  /** Shown once. Secret: never logged. */
  readonly recoveryCodes: readonly string[];
}

/** The signed-in agent's own account, for the redeem. The address is never stored or logged. */
export interface OwnAgentAccount {
  readonly accountId: Id<'Account'>;
  readonly emailNormalized: string;
  readonly displayName: string;
}

/**
 * identity's agent join, as agents needs it (adapter over identity's `AgentJoinFacade`). The
 * caller's context goes through unchanged; the agents module never reaches identity's agent
 * access writer itself.
 */
export interface AgentJoin {
  findInvitation(
    context: CallContext,
    input: { readonly token: string; readonly origin: string },
  ): Promise<Result<Id<'Invitation'>, AgentJoinRefusal>>;
  startAcceptance(
    context: CallContext,
    input: {
      readonly token: string;
      readonly displayName: string;
      readonly password: string;
      readonly origin: string;
    },
  ): Promise<Result<JoinEnrolment, AgentJoinRefusal>>;
  accept(
    context: CallContext,
    input: {
      readonly token: string;
      readonly accountId: Id<'Account'>;
      readonly displayName: string;
      readonly password: string;
      readonly secret: string;
      readonly tag: string;
      readonly expiresAt: string;
      readonly code: string;
      readonly origin: string;
    },
  ): Promise<Result<JoinedAccount, AgentJoinRefusal>>;
  ownAccount(context: CallContext): Promise<OwnAgentAccount | null>;
}

/** Nest token of the {@link AgentJoin}. */
export const AGENT_JOIN = Symbol('AGENT_JOIN');
