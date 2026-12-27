import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SellerMembershipRepository } from '../ports/seller-team.repository';

export interface SellerMemberAccountsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly memberships: SellerMembershipRepository;
}

/**
 * `sellerMemberAccounts` (sellers design 8.4), behind the seller-access contract that only `sellers`
 * imports: the ids of the accounts of a seller's members, whatever their state, for the purge of an
 * abandoned application. Some rows of other modules name only the account, and nothing can find them once
 * the accounts are erased. Rule `system`. Ids only; none for an unknown or an erased seller.
 */
export class SellerMemberAccounts extends UseCase<
  { readonly sellerId: Id<'Seller'> },
  readonly Id<'Account'>[],
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.seller-member-accounts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerMemberAccountsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    { market }: CallContext,
    { sellerId }: { readonly sellerId: Id<'Seller'> },
  ): Promise<Result<readonly Id<'Account'>[], never>> {
    return this.deps.unitOfWork.run<readonly Id<'Account'>[], never>(
      market,
      async () => {
        const members = await this.deps.memberships.findAllBySeller(market, sellerId);
        return ok([...new Set(members.map((member) => member.state.accountId))]);
      },
      { readOnly: true },
    );
  }
}
