import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLER_ACCESS_VIEW } from '../../contracts/permissions';
import type { EffectiveKeyResolver } from '../access/effective-keys';
import type { AccountRepository } from '../ports/account.repository';
import type { RoleGrantReader } from '../ports/role-grant-reader';
import type { SellerAccessStateRecord, SellerAccountReader } from '../ports/seller-account-reader';
import { readActingGrants, type GrantSubject } from '../roles/granting';
import { isActingAsSession } from '../sellers/access-decision-reads';

export interface SellerAccessStatesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly grants: RoleGrantReader;
  readonly effectiveKeys: EffectiveKeyResolver;
  readonly sellerAccounts: SellerAccountReader;
}

const USE_CASE = 'identity.seller-access-states';

/**
 * The access state of every registered seller of the Market that is not rejected, in one read
 * (seller map, ADR-0074 decision 6): a report counts thousands of sellers, and `sellerIdsByState`
 * stops at 100 a call. Ids, states and instants only: no owner, no personal field.
 *
 * Behind the seller-access contract that only `sellers` may import. Rule `permissions
 * [identity.seller-access.view]`, checked by the gate and again here in the read's own unit, before
 * any seller row, as `sellerIdsByState`: the system actor, a seller actor, an acting-as session and
 * an admin without the key are `access.denied`. Never over HTTP.
 */
export class SellerAccessStates extends UseCase<
  Record<string, never>,
  readonly SellerAccessStateRecord[],
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: USE_CASE,
    rule: { kind: 'permissions', allOf: [SELLER_ACCESS_VIEW.key] },
  };

  readonly #logger = new Logger('SellerAccessStates');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerAccessStatesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<readonly SellerAccessStateRecord[], AccessDenied>> {
    const { actor, market } = context;
    const result = await this.read(context);
    this.#logger.log({
      msg: USE_CASE,
      outcome: result.ok ? 'seller-states.read' : result.error.code,
      ...(result.ok ? { rows: result.value.length } : {}),
      ...(actor.kind === 'authenticated' ? { accountId: actor.accountId } : {}),
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  private async read({
    actor,
    market,
  }: CallContext): Promise<Result<readonly SellerAccessStateRecord[], AccessDenied>> {
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'admin' ||
      actor.sellerId !== null ||
      isActingAsSession(actor)
    ) {
      return err({ code: 'access.denied' });
    }
    const self: GrantSubject = { accountId: actor.accountId, population: 'admin', sellerId: null };
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<readonly SellerAccessStateRecord[], AccessDenied>> => {
        const acting = await readActingGrants(
          this.deps,
          market,
          self,
          [],
          [SELLER_ACCESS_VIEW.key],
        );
        if (acting === null) return err({ code: 'access.denied' });
        return ok(await this.deps.sellerAccounts.statesNotRejected(market));
      },
      { readOnly: true },
    );
  }
}
