import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import {
  UseCase,
  type AccessDeclaration,
  type SealedPermissionCatalogue,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLER_ROLE_EDIT } from '../../contracts/permissions';
import { TeamAccessConfirmedAudit } from '../../domain/audit';
import type { RoleSeed } from '../ports/role-seed';
import type { RoleRepository } from '../ports/seller-team.repository';
import type { TeamAccessRepository } from '../ports/team-access.repository';
import {
  readActingSellerGrants,
  sellerSubjectOf,
  type SellerActingDependencies,
} from '../sellers/seller-team';
import { pendingTeamAccess } from '../sellers/team-access';

export interface ConfirmTeamAccessUpdateInput {
  /** The `revision` of the list the owner read. */
  readonly revision: number;
}

export interface ConfirmTeamAccessUpdateOutput {
  readonly code: 'team-access.confirmed' | 'team-access.already-confirmed';
}

export type ConfirmTeamAccessUpdateFailure =
  | { readonly code: 'access.denied' }
  /** The list grew since the owner read it: nothing is written, read it again. */
  | { readonly code: 'team-access.changed' };

export interface ConfirmTeamAccessUpdateDependencies extends SellerActingDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly roles: Pick<RoleRepository, 'sellerRoles'>;
  readonly teamAccess: TeamAccessRepository;
  readonly permissions: Pick<SealedPermissionCatalogue, 'get'>;
  readonly seed: RoleSeed;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

/**
 * The Seller Owner confirms "Update team access" once for the store (seller panel upgrade 0.3;
 * Hassan R15). Rule `permissions [identity.seller-role.edit]` (protected) and, in the unit, the
 * Seller Owner role itself; the route also asks the owner's fresh two-step code. In one
 * serializable unit: the store's step to the revision read and its audit row. Members hold the added
 * keys from their next request (R4); custom roles have no additions, so they never change. A second
 * confirmation writes nothing.
 */
export class ConfirmTeamAccessUpdate extends UseCase<
  ConfirmTeamAccessUpdateInput,
  ConfirmTeamAccessUpdateOutput,
  ConfirmTeamAccessUpdateFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.confirm-team-access-update',
    rule: { kind: 'permissions', allOf: [SELLER_ROLE_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('ConfirmTeamAccessUpdate');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ConfirmTeamAccessUpdateDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ConfirmTeamAccessUpdateInput,
  ): Promise<Result<ConfirmTeamAccessUpdateOutput, ConfirmTeamAccessUpdateFailure>> {
    const { market } = context;
    const self = sellerSubjectOf(context);
    if (self === null || self.sellerId === null) return err({ code: 'access.denied' });
    const sellerId = self.sellerId;
    const result = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<ConfirmTeamAccessUpdateOutput, ConfirmTeamAccessUpdateFailure>> => {
        const acting = await readActingSellerGrants(
          this.deps,
          market,
          self,
          [],
          [SELLER_ROLE_EDIT.key],
        );
        if (acting === null) return err({ code: 'access.denied' });
        const reached = await this.deps.teamAccess.revisionOf(market, sellerId);
        if (input.revision <= reached) return ok({ code: 'team-access.already-confirmed' });
        const roles = await this.deps.roles.sellerRoles(market, sellerId);
        const pending = pendingTeamAccess(roles, reached, this.deps.permissions, this.deps.seed);
        if (pending === null || pending.revision !== input.revision) {
          return err({ code: 'team-access.changed' });
        }
        const added = await this.deps.teamAccess.add(market, {
          sellerId,
          revision: pending.revision,
          confirmedBy: self.accountId,
          reachedAt: this.deps.clock.now(),
        });
        if (!added) return ok({ code: 'team-access.already-confirmed' });
        await this.deps.audit.record(
          context,
          TeamAccessConfirmedAudit.entry(sellerId, {
            before: { revision: reached },
            after: { revision: pending.revision },
          }),
        );
        return ok({ code: 'team-access.confirmed' });
      },
      { isolation: 'serializable' },
    );
    this.#logger.log({
      msg: 'identity.confirm-team-access-update',
      outcome: result.ok ? result.value.code : result.error.code,
      sellerId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
