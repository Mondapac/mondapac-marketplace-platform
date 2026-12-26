import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { Account } from '../../domain/account';
import { SellerAccessErasedAudit } from '../../domain/audit';
import type { AccessDecisionRepository } from '../ports/access-decision.repository';
import type { AccountRepository } from '../ports/account.repository';
import type { InvitationRepository } from '../ports/invitation.repository';
import type { SellerAccessRepository } from '../ports/seller-access.repository';
import type {
  RoleAssignmentRepository,
  SellerMembershipRepository,
} from '../ports/seller-team.repository';

export interface EraseSellerAccessInput {
  readonly sellerId: Id<'Seller'>;
}

export interface EraseSellerAccessOutput {
  /** `erased` now, `already-erased` when an earlier call did it (safe to call twice). */
  readonly code: 'seller-access.erased' | 'seller-access.already-erased';
  readonly sellerId: Id<'Seller'>;
}

export type EraseSellerAccessFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'seller.unknown' }
  | { readonly code: 'seller-access.not-erasable' };

export interface EraseSellerAccessDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly memberships: SellerMembershipRepository;
  readonly assignments: RoleAssignmentRepository;
  readonly invitations: InvitationRepository;
  readonly sellerAccess: SellerAccessRepository;
  readonly decisions: AccessDecisionRepository;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

const NOT_ERASABLE = Object.freeze({ code: 'seller-access.not-erasable' as const });

/**
 * `identity.erase-seller-access`: erases a seller that was never approved (sellers design 8.4,
 * 14.2, R-9; Hassan M7; seller sign-up journey 0.6a). Rule `system`; only `sellers` can reach it,
 * through the seller-access contract, after it deleted the seller's file. `sellers.erase-purged-access` calls it.
 *
 * One serializable unit, so an approval, a re-application, an invitation or its acceptance that
 * runs at the same time either wins, and this unit starts again and reads it, or finds the seller
 * gone:
 * 1. The locks in the order of a sign-in: each member's credential, then the seller's row.
 * 2. The guards: registered here (else `seller.unknown`); `pending` or `rejected`, and no decision
 *    that shows an approval, ever (else `seller-access.not-erasable`, nothing changes). A member
 *    who also belongs to another seller, or is not a seller's account, is refused the same way: no
 *    path of today makes one, and this unit must never delete another shop's or person's account.
 * 3. Every member's role assignment, membership and account, as the purge of an unverified
 *    account: the account's key destroyed, its credential, sessions, links, second factor and
 *    challenges gone with the row. So the address is free to sign up again. No mark of it is kept:
 *    a mark guards a buyer's rewards, and these accounts are not buyers.
 * 4. The seller's invitations, which hold an invited address and name.
 * 5. The seller's row marked erased and its key destroyed: the reasons of its decisions and what
 *    `sellers` sealed never open again. The row and its decisions stay, ids and codes only,
 *    because decisions are append-only (data design 3.11, H6).
 *
 * A customer account with the same address is another account and is not touched. Custom roles need
 * an approved seller, so there are none. Logs and audits ids, codes and counts only.
 */
export class EraseSellerAccess extends UseCase<
  EraseSellerAccessInput,
  EraseSellerAccessOutput,
  EraseSellerAccessFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.erase-seller-access',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('EraseSellerAccess');

  constructor(
    gate: UseCaseGate,
    private readonly deps: EraseSellerAccessDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { sellerId }: EraseSellerAccessInput,
  ): Promise<Result<EraseSellerAccessOutput, EraseSellerAccessFailure>> {
    const { market } = context;
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { accounts, memberships, assignments, invitations, sellerAccess, decisions } = this.deps;
    const result = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<EraseSellerAccessOutput, EraseSellerAccessFailure>> => {
        const members = await memberships.findAllBySeller(market, sellerId);
        const accountIds = [...new Set(members.map((member) => member.state.accountId))];
        for (const accountId of accountIds) await accounts.lockCredential(market, accountId);
        const locked = await sellerAccess.lockForSession(market, sellerId);
        const access = locked ? await sellerAccess.findById(market, sellerId) : null;
        if (access === null) return err({ code: 'seller.unknown' });
        if (access.isErased) return ok({ code: 'seller-access.already-erased', sellerId });
        if (!access.isRegistered) return err({ code: 'seller.unknown' });
        const before = access.state.state;
        if (await decisions.wasEverApproved(market, sellerId)) return err(NOT_ERASABLE);
        if (!access.erase(this.deps.clock.now()).ok) return err(NOT_ERASABLE);
        // Every check comes before the first write.
        const erasable: Account[] = [];
        for (const accountId of accountIds) {
          const all = await memberships.findAllByAccount(market, accountId);
          if (all.some((membership) => membership.state.sellerId !== sellerId)) {
            return err(NOT_ERASABLE);
          }
          const account = await accounts.findById(market, accountId);
          // The membership's foreign key holds the account in place until this unit deletes it.
          if (account === null) throw new Error('EraseSellerAccess: a member has no account');
          if (account.state.population !== 'seller') return err(NOT_ERASABLE);
          erasable.push(account);
        }

        for (const member of members) await memberships.remove(market, member);
        for (const account of erasable) {
          const assignment = await assignments.findByAccount(market, account.state.id);
          if (assignment !== null) await assignments.remove(market, assignment);
          await accounts.remove(market, account);
        }
        const deletedInvitations = await invitations.removeAllOfSeller(market, sellerId);
        await sellerAccess.saveErased(market, access);
        await this.deps.audit.record(
          context,
          SellerAccessErasedAudit.entry(sellerId, {
            before: { state: before },
            after: { erasedAccounts: accountIds.length, deletedInvitations },
          }),
        );
        return ok({ code: 'seller-access.erased', sellerId });
      },
      { isolation: 'serializable' },
    );
    this.#logger.log({
      msg: 'identity.erase-seller-access',
      outcome: result.ok ? result.value.code : result.error.code,
      sellerId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
