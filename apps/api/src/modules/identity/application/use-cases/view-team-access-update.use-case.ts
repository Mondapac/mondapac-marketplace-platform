import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type SealedPermissionCatalogue,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLER_ROLE_EDIT } from '../../contracts/permissions';
import type { RoleSeed } from '../ports/role-seed';
import type { RoleRepository, SellerMembershipRepository } from '../ports/seller-team.repository';
import type { TeamAccessRepository } from '../ports/team-access.repository';
import {
  readActingSellerGrants,
  sellerSubjectOf,
  type SellerActingDependencies,
} from '../sellers/seller-team';
import { pendingTeamAccess, type PendingRoleAccess } from '../sellers/team-access';

export interface PendingRoleAccessWithMembers extends PendingRoleAccess {
  /** Active members of the store who hold the role now. */
  readonly members: number;
}

export interface TeamAccessUpdate {
  /** Null when nothing waits for the owner. */
  readonly pending: {
    readonly revision: number;
    readonly roles: readonly PendingRoleAccessWithMembers[];
  } | null;
}

export type ViewTeamAccessUpdateFailure = { readonly code: 'access.denied' };

export interface ViewTeamAccessUpdateDependencies extends SellerActingDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly memberships: Pick<SellerMembershipRepository, 'findActiveByAccount' | 'activeMembersOf'>;
  readonly roles: Pick<RoleRepository, 'sellerRoles'>;
  readonly teamAccess: Pick<TeamAccessRepository, 'revisionOf'>;
  readonly permissions: Pick<SealedPermissionCatalogue, 'get'>;
  readonly seed: RoleSeed;
}

/**
 * What "Update team access" asks the Seller Owner to confirm (seller panel upgrade 0.3): per default
 * role, the exact keys its members would gain and how many members hold it now. Only the owner
 * (`identity.seller-role.edit` is protected, and the actor must hold the Seller Owner role), only of
 * its own store. One read-only unit.
 */
export class ViewTeamAccessUpdate extends UseCase<
  Record<string, never>,
  TeamAccessUpdate,
  ViewTeamAccessUpdateFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.view-team-access-update',
    rule: { kind: 'permissions', allOf: [SELLER_ROLE_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('ViewTeamAccessUpdate');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ViewTeamAccessUpdateDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<TeamAccessUpdate, ViewTeamAccessUpdateFailure>> {
    const { market } = context;
    const self = sellerSubjectOf(context);
    if (self === null || self.sellerId === null) return err({ code: 'access.denied' });
    const sellerId = self.sellerId;
    const result = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<TeamAccessUpdate, ViewTeamAccessUpdateFailure>> => {
        const acting = await readActingSellerGrants(
          this.deps,
          market,
          self,
          [],
          [SELLER_ROLE_EDIT.key],
        );
        if (acting === null) return err({ code: 'access.denied' });
        const reached = await this.deps.teamAccess.revisionOf(market, sellerId);
        const roles = await this.deps.roles.sellerRoles(market, sellerId);
        const pending = pendingTeamAccess(roles, reached, this.deps.permissions, this.deps.seed);
        if (pending === null) return ok({ pending: null });
        const members = await this.deps.memberships.activeMembersOf(market, sellerId);
        const holders = new Map<Id<'Role'>, number>();
        for (const grant of (await this.deps.grants.grantsOf(market, members)).values()) {
          holders.set(grant.roleId, (holders.get(grant.roleId) ?? 0) + 1);
        }
        return ok({
          pending: {
            revision: pending.revision,
            roles: pending.roles.map((role) => ({
              ...role,
              members: holders.get(role.roleId) ?? 0,
            })),
          },
        });
      },
      { readOnly: true },
    );
    this.#logger.log({
      msg: 'identity.view-team-access-update',
      outcome: !result.ok ? result.error.code : result.value.pending === null ? 'none' : 'pending',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
