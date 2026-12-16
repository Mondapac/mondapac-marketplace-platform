import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  logJoin,
  lookUpAgentJoinInvitation,
  type AgentJoinLookupDependencies,
} from '../agents/agent-join-lookup';

export interface FindAgentJoinInvitationInput {
  /** The token from the fragment of the agent invitation's link. */
  readonly token: string;
  /** The client's origin key (IPv4 or IPv6 /64): the `sign-in.origin` counter. */
  readonly origin: string;
}

/** The pending agent invitation of the token: its id only, for the agents module's join code row. */
export interface FindAgentJoinInvitationOutput {
  readonly invitationId: Id<'Invitation'>;
}

export type FindAgentJoinInvitationFailure =
  | { readonly code: 'invitation.rejected' }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'access.unavailable' };

/**
 * The agent invitation of a link token (ADR-0045 decision 3; agents phase 2 B1, part 3b), for the
 * agents module's join: it finds its join code row by the invitation id. Rule `anonymous`: the
 * token is the credential. One short unit counts the request on `sign-in.origin`; anything but a
 * dispatched, pending, unexpired agent invitation answers `invitation.rejected` and stays counted
 * (see {@link lookUpAgentJoinInvitation}). Reads only; the token is not used up.
 */
export class FindAgentJoinInvitation extends UseCase<
  FindAgentJoinInvitationInput,
  FindAgentJoinInvitationOutput,
  FindAgentJoinInvitationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.find-agent-join-invitation',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('FindAgentJoinInvitation');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentJoinLookupDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: FindAgentJoinInvitationInput,
  ): Promise<Result<FindAgentJoinInvitationOutput, FindAgentJoinInvitationFailure>> {
    let found;
    try {
      found = await lookUpAgentJoinInvitation(this.deps, context, input, () => null);
    } catch {
      logJoin(this.#logger, 'identity.agent-join-invitation.unavailable', context, {});
      return err({ code: 'access.unavailable' });
    }
    if (!found.ok) return err({ code: 'access.unavailable' });
    const value = found.value;
    if (value.kind === 'throttled') {
      return err({ code: 'request.throttled', retryAfterSeconds: value.retryAfterSeconds });
    }
    if (value.kind !== 'found') {
      logJoin(this.#logger, 'identity.agent-join-invitation.rejected', context, {});
      return err({ code: 'invitation.rejected' });
    }
    return ok({ invitationId: value.invitationId });
  }
}
