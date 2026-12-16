import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { normalisedEmailAddress, type AgentInvitationsFacade } from '../../identity';
import type {
  AgentInvitationRefusal,
  AgentInvitations,
  EmailNormaliser,
} from '../application/ports/agent-invitations';

const logger = new Logger('AgentsInvitations');

/** {@link AgentInvitations} on identity's `AgentInvitationsFacade`. */
export class IdentityAgentInvitations implements AgentInvitations {
  constructor(private readonly identity: AgentInvitationsFacade) {}

  async lifetimeMinutes(context: CallContext): Promise<number | null> {
    const read = await this.identity.invitationLifetimeMinutes(context);
    return read.ok ? read.value : null;
  }

  async issue(
    context: CallContext,
    input: {
      readonly invitationId: Id<'Invitation'>;
      readonly email: string;
      readonly origin: string;
    },
  ): Promise<Result<void, AgentInvitationRefusal>> {
    const issued = await this.identity.issue(context, input);
    if (issued.ok) return ok(undefined);
    const refusal = issued.error;
    switch (refusal.code) {
      case 'validation.failed':
      case 'account.exists':
      case 'invitation.already-pending':
      case 'access.unavailable':
        return err({ code: refusal.code });
      case 'request.throttled':
        return err({ code: refusal.code, retryAfterSeconds: refusal.retryAfterSeconds });
      default:
        return err({ code: 'access.denied' });
    }
  }

  async revoke(context: CallContext, invitationId: Id<'Invitation'>): Promise<boolean> {
    const revoked = await this.identity.revoke(context, invitationId);
    if (!revoked.ok) {
      // Not pending any more, or refused: the code only (no address), so the two can be told apart.
      logger.log({
        msg: 'agents.revoke-agent-invitation',
        outcome: revoked.error.code,
        invitationId,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
    }
    return revoked.ok;
  }
}

/** {@link EmailNormaliser} on identity's own normalisation. */
export const identityEmailNormaliser: EmailNormaliser = {
  normalise: (raw) => normalisedEmailAddress(raw),
};
