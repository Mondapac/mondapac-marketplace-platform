import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SellerAccountReader, SellerActivityRecord } from '../ports/seller-account-reader';
import { MAX_SELLER_IDS, type SellerAccessOfFailure } from '../sellers/read-seller-access';

export interface SellerLastActivityDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellerAccounts: SellerAccountReader;
}

/**
 * `sellerLastActivity` (sellers design 8.4; seller sign-up PR 0.6b), behind the seller-access contract
 * that only `sellers` imports: the state of each registered seller and when something last happened to it
 * here, for the purge of abandoned applications. Rule `system`. States and instants only. A failed read
 * throws: nobody is purged on a guess.
 */
export class SellerLastActivity extends UseCase<
  { readonly sellerIds: readonly Id<'Seller'>[] },
  readonly SellerActivityRecord[],
  SellerAccessOfFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.seller-last-activity',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerLastActivityDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    { market }: CallContext,
    { sellerIds }: { readonly sellerIds: readonly Id<'Seller'>[] },
  ): Promise<Result<readonly SellerActivityRecord[], SellerAccessOfFailure>> {
    if (sellerIds.length > MAX_SELLER_IDS) {
      return err({ code: 'validation.failed', fields: [{ path: 'sellerIds', code: 'length' }] });
    }
    return this.deps.unitOfWork.run<readonly SellerActivityRecord[], SellerAccessOfFailure>(
      market,
      async () => ok(await this.deps.sellerAccounts.lastActivityOf(market, sellerIds)),
      { readOnly: true },
    );
  }
}
