import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AccountRepository } from '../ports/account.repository';

/**
 * What the agents module needs of the signed-in agent's own account to finish an interrupted
 * join (ADR-0045 decision 3, `POST /agents/me/redeem`): the id, the normalised address (agents
 * compares its HMAC with the join code's, never stores it) and the name. Personal data: the
 * caller never logs, stores or forwards the address.
 */
export interface AgentJoinAccountOutput {
  readonly accountId: Id<'Account'>;
  readonly emailNormalized: string;
  readonly displayName: string;
}

export type AgentJoinAccountFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface AgentJoinAccountDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
}

/**
 * The signed-in agent's own account (agents phase 2 B1, part 3b). Rule `agent-self`: the gate
 * passes only an agent session whose `agent_access` is active; the account read is the actor's
 * own, in the actor's Market, and must still be an active agent account with an address. Reads
 * only.
 */
export class AgentJoinAccount extends UseCase<
  Record<string, never>,
  AgentJoinAccountOutput,
  AgentJoinAccountFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.agent-join-account',
    rule: { kind: 'agent-self' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentJoinAccountDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<AgentJoinAccountOutput, AgentJoinAccountFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'agent') {
      return err({ code: 'access.denied' });
    }
    let read;
    try {
      read = await this.deps.unitOfWork.run(
        market,
        async () => ok(await this.deps.accounts.findById(market, actor.accountId)),
        { readOnly: true },
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
    if (!read.ok) return err({ code: 'access.unavailable' });
    const account = read.value;
    if (
      account === null ||
      account.state.population !== 'agent' ||
      account.state.status !== 'active' ||
      account.state.displayName === null
    ) {
      return err({ code: 'access.denied' });
    }
    return ok({
      accountId: account.state.id,
      emailNormalized: account.state.email.normalized,
      displayName: account.state.displayName,
    });
  }
}
