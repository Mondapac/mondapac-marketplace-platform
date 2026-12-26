import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SECOND_ADMIN_WAIT_HOURS } from '../../contracts/identity.facade';
import type { ActiveSecondFactorReader } from '../access/account-access-reviewers';
import type { RoleAssignmentRepository, RoleRepository } from '../ports/seller-team.repository';

export type SettledPlatformAdminsFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface SettledPlatformAdminsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly roles: Pick<RoleRepository, 'findSystemRole'>;
  readonly assignments: Pick<RoleAssignmentRepository, 'activeHoldersOf' | 'findByAccount'>;
  readonly factors: ActiveSecondFactorReader;
  readonly clock: Clock;
}

/**
 * `settledPlatformAdmins` (ADR-0073 decision 10.2; tax section PR 1.1): the admins of the Market who
 * count where two of them must agree. A change of role is live before it is reviewed, so one admin
 * could make the second one: an admin therefore counts only once they have held the role for
 * {@link SECOND_ADMIN_WAIT_HOURS} hours, time for the review to stop it. Only the Platform
 * Administrator role counts: a custom role can be given another key later without a trace on the
 * assignment. They are active, with a verified email and an active second factor.
 *
 * Rule `own-resources`: an admin asks for a decision of their own; anybody else is refused. Ids only.
 * A failed read is `access.unavailable`, never a guess.
 */
export class SettledPlatformAdmins extends UseCase<
  Record<string, never>,
  readonly Id<'Account'>[],
  SettledPlatformAdminsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.settled-platform-admins',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('SettledPlatformAdmins');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettledPlatformAdminsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<readonly Id<'Account'>[], SettledPlatformAdminsFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const { unitOfWork, roles, assignments, factors, clock } = this.deps;
    const latest = clock.now().subtract({ hours: SECOND_ADMIN_WAIT_HOURS });
    try {
      const read = await unitOfWork.run(
        market,
        async () => {
          const role = await roles.findSystemRole(market, 'platform');
          if (role === null) return ok([]);
          const holders = await assignments.activeHoldersOf(market, role.state.id);
          const withFactor = await factors.activeAmong(market, holders);
          const settled: Id<'Account'>[] = [];
          for (const accountId of holders) {
            if (!withFactor.has(accountId)) continue;
            const held = await assignments.findByAccount(market, accountId);
            if (
              held !== null &&
              held.state.roleId === role.state.id &&
              Temporal.Instant.compare(held.state.assignedAt, latest) <= 0
            ) {
              settled.push(accountId);
            }
          }
          return ok(settled);
        },
        { readOnly: true },
      );
      if (read.ok) return read;
    } catch {
      // Unavailable below.
    }
    this.#logger.error({
      msg: 'identity.settled-platform-admins.unavailable',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
}
