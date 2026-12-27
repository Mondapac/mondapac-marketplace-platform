import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SellerOwnerSecurityReader } from '../ports/seller-owner-security.reader';
import { parseSellerIds, type SellerAccessOfFailure } from '../sellers/read-seller-access';

export interface SellerOwnersSecondFactorInput {
  readonly sellerIds: readonly string[];
}

export interface SellerOwnersSecondFactorDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly ownerSecurity: SellerOwnerSecurityReader;
}

/**
 * `identity.seller-owners-second-factor` (ADR-0018 decision 5; commission-payouts design 4.6 condition 5,
 * request ID-3): whether the owner of each seller is protected by an active second factor, for the
 * payout run only. Every owner must be: a store has one today, and a second one without a factor could
 * move the money just as well. Rule `system`; one boolean per seller, never a person. A read that fails
 * throws, so that nobody takes it for a yes or a no.
 */
export class SellerOwnersSecondFactor extends UseCase<
  SellerOwnersSecondFactorInput,
  ReadonlyMap<Id<'Seller'>, boolean>,
  SellerAccessOfFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.seller-owners-second-factor',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerOwnersSecondFactorDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SellerOwnersSecondFactorInput,
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, boolean>, SellerAccessOfFailure>> {
    const parsed = parseSellerIds(input.sellerIds);
    if (!parsed.ok) return parsed;
    const ids = [...parsed.value];
    if (ids.length === 0) return ok(new Map());
    const { market } = context;
    return this.deps.unitOfWork.run<ReadonlyMap<Id<'Seller'>, boolean>, never>(
      market,
      async () => {
        const owners = await this.deps.ownerSecurity.ownersOf(market, ids);
        return ok(
          new Map(
            ids.map((id): [Id<'Seller'>, boolean] => {
              const own = owners.filter(({ sellerId }) => sellerId === id);
              const secured = own.every((owner) => owner.usable && owner.secondFactorActive);
              return [id, own.length > 0 && secured];
            }),
          ),
        );
      },
      { readOnly: true },
    );
  }
}
