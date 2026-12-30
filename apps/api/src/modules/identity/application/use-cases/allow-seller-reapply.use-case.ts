import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLER_ACCESS_APPROVE } from '../../contracts/permissions';
import { parseAccessReason, type AccessReasonInvalid } from '../../domain/access-decision';
import { SellerAccessReapplyAllowedAudit } from '../../domain/audit';
import type { SellerAccessWrongState } from '../../domain/seller-access';
import type { EffectiveKeyResolver } from '../access/effective-keys';
import type { AccountRepository } from '../ports/account.repository';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { PurgedApplications } from '../ports/purged-applications';
import type { ReapplyAllowanceRepository } from '../ports/reapply-allowance.repository';
import type { RoleGrantReader } from '../ports/role-grant-reader';
import type { SellerAccessRepository } from '../ports/seller-access.repository';
import { readActingGrants } from '../roles/granting';

export interface AllowSellerReapplyInput {
  readonly sellerId: Id<'Seller'>;
  /** Why, for the record: 1 to 2000 characters. Admins read it; the seller never does. */
  readonly reason: unknown;
}

export interface SellerReapplyAllowed {
  readonly code: 'seller-access.reapply-allowed';
  readonly sellerId: Id<'Seller'>;
  readonly allowanceId: Id<'ReapplyAllowance'>;
}

export type AllowSellerReapplyFailure =
  | { readonly code: 'seller.unknown' }
  /** Not rejected, or it may still apply again by itself. */
  | SellerAccessWrongState
  | AccessReasonInvalid
  /** The Market configures no re-apply limit: fail closed, as the re-application. */
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'access.denied' };

export interface AllowSellerReapplyDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellerAccess: SellerAccessRepository;
  readonly reapplyAllowances: ReapplyAllowanceRepository;
  readonly purgedApplications: PurgedApplications;
  readonly accounts: AccountRepository;
  readonly grants: RoleGrantReader;
  readonly effectiveKeys: EffectiveKeyResolver;
  readonly policy: IdentityMarketPolicy;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * "Allow one more application" (sellers design R-7; sellers `ux.md` F18 step 6): the way out for a
 * rejected seller with no re-application left. Rule `permissions
 * [identity.seller-access.approve]`, the key of the decision it reopens. The seller stays
 * rejected but may apply once more past the limit, and the Seller Owner is mailed (E23).
 *
 * One read-write unit at READ COMMITTED, in the order of `decideSellerAccess`: the seller row's
 * lock, the actor again, the registered seller, the state, then the reason. A second click finds a
 * seller that may apply again: `seller-access.wrong-state`, so it never adds two. The reason is
 * sealed under the seller's key in `reapply_allowances`; the event, the audit row and the log hold
 * ids and numbers only.
 *
 * A seller whose application `sellers` has purged is `seller.unknown`, asked before the unit: its access is
 * about to be erased, so there is nothing left to apply with. `sellers` cannot answer: nothing is allowed.
 */
export class AllowSellerReapply extends UseCase<
  AllowSellerReapplyInput,
  SellerReapplyAllowed,
  AllowSellerReapplyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.allow-seller-reapply',
    rule: { kind: 'permissions', allOf: [SELLER_ACCESS_APPROVE.key] },
  };

  readonly #logger = new Logger('AllowSellerReapply');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AllowSellerReapplyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AllowSellerReapplyInput,
  ): Promise<Result<SellerReapplyAllowed, AllowSellerReapplyFailure>> {
    const result = await this.allow(context, input);
    this.#logger.log({
      msg: 'identity.allow-seller-reapply',
      outcome: result.ok ? result.value.code : result.error.code,
      sellerId: input.sellerId,
      ...(result.ok ? { allowanceId: result.value.allowanceId } : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  private async allow(
    context: CallContext,
    input: AllowSellerReapplyInput,
  ): Promise<Result<SellerReapplyAllowed, AllowSellerReapplyFailure>> {
    const { market, actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const limit = this.deps.policy.sellerReapplyLimit(market);
    if (limit === null) return err({ code: 'access.unavailable' });
    const { sellerId } = input;
    if (await this.deps.purgedApplications.wasPurged(context, sellerId)) {
      return err({ code: 'seller.unknown' });
    }
    const self = { accountId: actor.accountId, population: 'admin' as const, sellerId: null };
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<SellerReapplyAllowed, AllowSellerReapplyFailure>> => {
        const { sellerAccess } = this.deps;
        const now = this.deps.clock.now();
        const locked = await sellerAccess.lockForSession(market, sellerId);
        const reading = await readActingGrants(
          this.deps,
          market,
          self,
          [],
          [SELLER_ACCESS_APPROVE.key],
        );
        if (reading === null) return err({ code: 'access.denied' });
        const access = locked ? await sellerAccess.findById(market, sellerId) : null;
        if (access === null || !access.isRegistered) return err({ code: 'seller.unknown' });
        const allowanceId = this.deps.ids.next<'ReapplyAllowance'>();
        const allowed = access.allowReapply(allowanceId, now, limit);
        if (!allowed.ok) return allowed;
        const reason = parseAccessReason(input.reason);
        if (!reason.ok) return reason;
        await sellerAccess.save(market, access);
        await this.deps.reapplyAllowances.add(market, {
          id: allowanceId,
          sellerId,
          reason: reason.value,
          allowedByAccountId: actor.accountId,
          allowedAt: now,
        });
        await this.deps.outbox.append(context, access.pendingEvents);
        await this.deps.audit.record(
          context,
          SellerAccessReapplyAllowedAudit.entry(sellerId, {
            after: {
              allowanceId,
              reapplyCount: access.state.reapplyCount,
            },
          }),
        );
        return ok({ code: 'seller-access.reapply-allowed', sellerId, allowanceId });
      },
    );
  }
}
