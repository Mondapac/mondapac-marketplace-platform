import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SECOND_ADMIN_WAIT_HOURS } from '../../contracts/identity.facade';
import type { AccountRepository } from '../ports/account.repository';
import type { RoleAssignmentRepository, RoleRepository } from '../ports/seller-team.repository';
import type { SettledPlatformAdminsFailure } from './settled-platform-admins.use-case';

export interface AdminAccountSettledDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: Pick<AccountRepository, 'findById'>;
  readonly roles: Pick<RoleRepository, 'findById'>;
  readonly assignments: Pick<RoleAssignmentRepository, 'findByAccount'>;
  readonly clock: Clock;
}

/**
 * `adminAccountSettled`: whether an admin account has been one long enough to ask for something that
 * another admin approves. Any role in the platform counts, held for {@link SECOND_ADMIN_WAIT_HOURS}
 * hours, on an active account with a verified email; another role, or enabling a disabled account,
 * starts the wait again. So an admin cannot make an account, ask with it and approve that at once.
 * Who may approve is the stricter `settledPlatformAdmins`.
 *
 * Rule `own-resources`: an admin asks for a decision of their own; anybody else is refused. A failed
 * read is `access.unavailable`, never a guess.
 */
export class AdminAccountSettled extends UseCase<
  { readonly accountId: Id<'Account'> },
  boolean,
  SettledPlatformAdminsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.admin-account-settled',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('AdminAccountSettled');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminAccountSettledDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { accountId }: { readonly accountId: Id<'Account'> },
  ): Promise<Result<boolean, SettledPlatformAdminsFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const { unitOfWork, accounts, roles, assignments, clock } = this.deps;
    const latest = clock.now().subtract({ hours: SECOND_ADMIN_WAIT_HOURS });
    const isSettled = (since: Temporal.Instant) => Temporal.Instant.compare(since, latest) <= 0;
    try {
      const read = await unitOfWork.run(
        market,
        async () => {
          const account = await accounts.findById(market, accountId);
          if (account?.state.population !== 'admin') return ok(false);
          if (account.state.status !== 'active' || !account.isEmailVerified) return ok(false);
          if (account.enabledAt !== null && !isSettled(account.enabledAt)) return ok(false);
          const held = await assignments.findByAccount(market, accountId);
          if (held === null || !isSettled(held.state.assignedAt)) return ok(false);
          const role = await roles.findById(market, held.state.roleId);
          return ok(role?.state.scope === 'platform');
        },
        { readOnly: true },
      );
      if (read.ok) return read;
    } catch {
      // Unavailable below.
    }
    this.#logger.error({
      msg: 'identity.admin-account-settled.unavailable',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
}
