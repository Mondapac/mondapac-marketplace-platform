import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { AgentInvitationIssuedAudit, AgentInvitationRevokedAudit } from '../../domain/audit';
import { parseEmailAddress } from '../../domain/email-address';
import { Invitation } from '../../domain/invitation';
import {
  AGENT_INVITATION_RULE,
  AGENT_INVITATION_RULE_KEYS,
  issuingAdmin,
  logOutcome,
  type AgentInvitationDependencies,
} from '../agents/agent-invitation-access';
import { InvitationAlreadyPendingError } from '../ports/invitation.repository';
import { readActingGrants } from '../roles/granting';
import { reserveInvitationMail } from '../sellers/invitation-mail-budget';

export interface IssueAgentInvitationInput {
  /**
   * The id the agents module chose for the invitation, already stored on its join code (the code
   * row is written first, so an invitation never exists without its code).
   */
  readonly invitationId: Id<'Invitation'>;
  /** The invitee's address. Personal data: never logged or audited. */
  readonly email: string;
  /** The admin's client: the `mail.origin` key of the invitation mail (6.8). */
  readonly origin: string;
}

export interface IssueAgentInvitationOutput {
  readonly invitationId: Id<'Invitation'>;
  /** Whether a pending agent invitation for the same address was revoked first. */
  readonly replaced: boolean;
}

export type IssueAgentInvitationFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  /** The Market already has an agent account with this address (one per Market and population). */
  | { readonly code: 'account.exists' }
  /** `mail.account` of the address or `mail.origin` is used up (6.8). */
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  /** A concurrent issue for the same address won (the agents module refuses it first). */
  | { readonly code: 'invitation.already-pending' }
  /** The Market configures no agent invitation lifetime. */
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'access.denied' };

interface FieldProblem {
  readonly path: string;
  readonly code: string;
}

/**
 * Issues the agent invitation of a join code (ADR-0045 decision 3; agents phase 2 B1, part 3a).
 * Called only by the agents module, after its code row is stored in its own unit (units do not
 * nest), with the id stored on that row. Rule `permissions [agents.codes.issue]` (protected); the
 * agents module spent the admin's two-step code with the code row.
 *
 * In one unit: the actor, still an active, verified admin holding the key (re-read here, as every
 * invitation); an address that already has an agent account is refused (`account.exists`); the
 * mail is counted on `mail.account` (agent population) and `mail.origin`, as the other
 * invitations; a pending agent invitation of the same address is revoked first (the agents module
 * holds one open code per address, so a pending invitation without one is stale); then the
 * invitation, without a token, and `identity.invitation-issued.v2`, on which the agent invitation
 * mail mints the token and sends it to the agent portal's acceptance page. Audited
 * `identity.agent-invitation.issued` as the actor. The address is never logged or audited.
 */
export class IssueAgentInvitation extends UseCase<
  IssueAgentInvitationInput,
  IssueAgentInvitationOutput,
  IssueAgentInvitationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.issue-agent-invitation',
    rule: AGENT_INVITATION_RULE,
  };

  readonly #logger = new Logger('IssueAgentInvitation');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentInvitationDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: IssueAgentInvitationInput,
  ): Promise<Result<IssueAgentInvitationOutput, IssueAgentInvitationFailure>> {
    const { market } = context;
    const self = issuingAdmin(context);
    if (self === null) return err({ code: 'access.denied' });
    const email = parseEmailAddress(input.email);
    if (!email.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'email', code: 'format' }] });
    }
    const lifetime = this.deps.policy.invitationLifetimeMinutes(market, 'agent');
    if (lifetime === null) return err({ code: 'access.unavailable' });

    let result: Result<IssueAgentInvitationOutput, IssueAgentInvitationFailure>;
    try {
      result = await this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<IssueAgentInvitationOutput, IssueAgentInvitationFailure>> => {
          const now = this.deps.clock.now();
          if (
            (await readActingGrants(this.deps, market, self, [], AGENT_INVITATION_RULE_KEYS)) ===
            null
          ) {
            return err({ code: 'access.denied' });
          }
          const existing = await this.deps.accounts.findByEmail(
            market,
            'agent',
            email.value.normalized,
          );
          if (existing !== null) return err({ code: 'account.exists' });
          const budget = await reserveInvitationMail(
            this.deps,
            market,
            'agent',
            email.value.normalized,
            input.origin,
            now,
          );
          if (!budget.allowed) {
            return err({ code: 'request.throttled', retryAfterSeconds: budget.retryAfterSeconds });
          }
          const pending = await this.deps.invitations.findPendingAgentInvitationFor(
            market,
            email.value.normalized,
          );
          let replaced = false;
          if (pending !== null) {
            pending.revoke(now);
            await this.deps.invitations.save(market, pending);
            await this.deps.outbox.append(context, pending.pendingEvents);
            await this.deps.audit.record(
              context,
              AgentInvitationRevokedAudit.entry(pending.state.id, { after: { cause: 'replaced' } }),
            );
            replaced = true;
          }
          const invitation = Invitation.issue({
            id: input.invitationId,
            marketId: market.marketId,
            kind: 'agent',
            email: email.value,
            roleId: null,
            sellerId: null,
            invitedByAccountId: self.accountId,
            now,
          });
          await this.deps.invitations.add(market, invitation);
          await this.deps.outbox.append(context, invitation.pendingEvents);
          await this.deps.audit.record(
            context,
            AgentInvitationIssuedAudit.entry(invitation.state.id, { after: { replaced } }),
          );
          return ok({ invitationId: invitation.state.id, replaced });
        },
      );
    } catch (error) {
      // The agents module holds one open code per address, and a pending invitation is revoked
      // above in the same unit: a race of two issues for one address ends here.
      if (!(error instanceof InvitationAlreadyPendingError)) throw error;
      result = err({ code: 'invitation.already-pending' });
    }
    logOutcome(
      this.#logger,
      'identity.issue-agent-invitation',
      context,
      result.ok ? 'issued' : result.error.code,
      result.ok ? result.value.invitationId : null,
    );
    return result;
  }
}
