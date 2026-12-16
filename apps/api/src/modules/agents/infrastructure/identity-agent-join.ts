import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AgentJoinFacade } from '../../identity/contracts/agent-join.facade';
import type {
  AgentJoin,
  AgentJoinRefusal,
  JoinEnrolment,
  JoinedAccount,
  OwnAgentAccount,
} from '../application/ports/agent-join';

/**
 * identity's refusal as agents answers it: every cause about the invitation, and a gate refusal,
 * is `rejected`; what the person typed and the limits keep their codes.
 */
function refusalOf(error: { readonly code: string } & Record<string, unknown>): AgentJoinRefusal {
  switch (error.code) {
    case 'validation.failed':
      return {
        code: 'validation.failed',
        fields: Array.isArray(error.fields)
          ? (error.fields as { path: string; code: string }[])
          : [],
      };
    case 'password.rejected':
      return { code: 'password.rejected', rule: String(error.rule) };
    case 'invitation.enrolment-expired':
    case 'second-factor.invalid':
    case 'request.busy':
    case 'access.unavailable':
      return { code: error.code };
    case 'second-factor.locked':
    case 'request.throttled':
      return { code: error.code, retryAfterSeconds: Number(error.retryAfterSeconds) };
    default:
      return { code: 'rejected' };
  }
}

/** {@link AgentJoin} on identity's `AgentJoinFacade`. */
export class IdentityAgentJoin implements AgentJoin {
  constructor(private readonly identity: AgentJoinFacade) {}

  async findInvitation(
    context: CallContext,
    input: { readonly token: string; readonly origin: string },
  ): Promise<Result<Id<'Invitation'>, AgentJoinRefusal>> {
    const found = await this.identity.findInvitation(context, input);
    return found.ok ? ok(found.value.invitationId) : err(refusalOf(found.error));
  }

  async startAcceptance(
    context: CallContext,
    input: {
      readonly token: string;
      readonly displayName: string;
      readonly password: string;
      readonly origin: string;
    },
  ): Promise<Result<JoinEnrolment, AgentJoinRefusal>> {
    const started = await this.identity.startAcceptance(context, input);
    return started.ok ? ok(started.value) : err(refusalOf(started.error));
  }

  async accept(
    context: CallContext,
    input: Parameters<AgentJoin['accept']>[1],
  ): Promise<Result<JoinedAccount, AgentJoinRefusal>> {
    const accepted = await this.identity.accept(context, input);
    if (!accepted.ok) return err(refusalOf(accepted.error));
    return ok({
      accountId: accepted.value.accountId,
      displayName: accepted.value.displayName,
      recoveryCodes: accepted.value.recoveryCodes,
    });
  }

  async ownAccount(context: CallContext): Promise<OwnAgentAccount | null> {
    const read = await this.identity.ownAccount(context);
    return read.ok ? read.value : null;
  }
}
