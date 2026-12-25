import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CustomerOwnSellersFailure } from '../../contracts/identity.facade';
import type { AccountRepository } from '../ports/account.repository';

/** The most sellers one read asks about; an order has far fewer. */
export const MAX_OWN_SELLERS_ASKED = 200;

export interface CustomerOwnSellersInput {
  readonly accountId: Id<'Account'>;
  readonly sellerIds: readonly Id<'Seller'>[];
}

export interface CustomerOwnSellersDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: Pick<AccountRepository, 'sellersSharingAddressWithCustomer'>;
}

/**
 * `identity.customer-own-sellers`: which of these shops a customer's sign-in address belongs to, as a
 * member of its team now or before. As `identity.own-account-tied-to-seller` with `ever`, for work
 * without a session: a purchase in one's own shop earns no points (marketing PR 6.1). Rule `system`;
 * seller ids only. A failed read throws, and the caller tries again.
 */
export class CustomerOwnSellers extends UseCase<
  CustomerOwnSellersInput,
  readonly Id<'Seller'>[],
  CustomerOwnSellersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.customer-own-sellers',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustomerOwnSellersDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    { market }: CallContext,
    { accountId, sellerIds }: CustomerOwnSellersInput,
  ): Promise<Result<readonly Id<'Seller'>[], CustomerOwnSellersFailure>> {
    if (
      !parseId(accountId).ok ||
      sellerIds.length > MAX_OWN_SELLERS_ASKED ||
      !sellerIds.every((id) => parseId(id).ok)
    ) {
      return err({ code: 'validation.failed' });
    }
    return this.deps.unitOfWork.run<readonly Id<'Seller'>[], CustomerOwnSellersFailure>(
      market,
      async () =>
        ok(
          await this.deps.accounts.sellersSharingAddressWithCustomer(market, accountId, sellerIds),
        ),
      { readOnly: true },
    );
  }
}
