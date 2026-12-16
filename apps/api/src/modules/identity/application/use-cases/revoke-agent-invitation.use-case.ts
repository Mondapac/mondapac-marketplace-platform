import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { AgentInvitationRevokedAudit } from '../../domain/audit';
import {
  AGENT_INVITATION_RULE,
  AGENT_INVITATION_RULE_KEYS,
  issuingAdmin,
  logOutcome,
  type AgentInvitationDependencies,
} from '../agents/agent-invitation-access';
import { readActingGrants } from '../roles/granting';

export interface RevokeAgentInvitationInput {
  readonly invitationId: Id<'Invitation'>;
}

export type RevokeAgentInvitationFailure =
  /** No agent invitation with this id in the Market. */
  | { readonly code: 'invitation.unknown' }
  /** Already accepted or revoked. */
  | { readonly code: 'invitation.rejected' }
  | { readonly code: 'access.denied' };

/**
 * Revokes the pending agent invitation of a join code (ADR-0045 decision 3: revoking a code
 * revokes its invitation). Called only by the agents module, after the code is closed in its own
 * unit, and when an issue could not be completed. Rule `permissions [agents.codes.issue]`. Reads
 * only through `findAgentInvitation`, so no admin, seller-owner or staff invitation is ever
 * revoked here. `identity.invitation-revoked.v2` and `identity.agent-invitation.revoked` as the
 * actor; the address is cleared with the decision.
 */
export class RevokeAgentInvitation extends UseCase<
  RevokeAgentInvitationInput,
  { readonly invitationId: Id<'Invitation'> },
  RevokeAgentInvitationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.revoke-agent-invitation',
    rule: AGENT_INVITATION_RULE,
  };

  readonly #logger = new Logger('RevokeAgentInvitation');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentInvitationDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RevokeAgentInvitationInput,
  ): Promise<Result<{ readonly invitationId: Id<'Invitation'> }, RevokeAgentInvitationFailure>> {
    const { market } = context;
    const self = issuingAdmin(context);
    if (self === null) return err({ code: 'access.denied' });
    const result = await this.deps.unitOfWork.run(
      market,
      async (): Promise<
        Result<{ readonly invitationId: Id<'Invitation'> }, RevokeAgentInvitationFailure>
      > => {
        if (
          (await readActingGrants(this.deps, market, self, [], AGENT_INVITATION_RULE_KEYS)) === null
        ) {
          return err({ code: 'access.denied' });
        }
        const invitation = await this.deps.invitations.findAgentInvitation(
          market,
          input.invitationId,
        );
        if (invitation === null) return err({ code: 'invitation.unknown' });
        if (!invitation.revoke(this.deps.clock.now()).ok) {
          return err({ code: 'invitation.rejected' });
        }
        await this.deps.invitations.save(market, invitation);
        await this.deps.outbox.append(context, invitation.pendingEvents);
        await this.deps.audit.record(
          context,
          AgentInvitationRevokedAudit.entry(invitation.state.id, { after: { cause: 'revoked' } }),
        );
        return ok({ invitationId: invitation.state.id });
      },
    );
    logOutcome(
      this.#logger,
      'identity.revoke-agent-invitation',
      context,
      result.ok ? 'revoked' : result.error.code,
      input.invitationId,
    );
    return result;
  }
}
