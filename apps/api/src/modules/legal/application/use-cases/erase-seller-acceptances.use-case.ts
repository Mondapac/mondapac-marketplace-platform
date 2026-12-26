import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SellerAcceptanceDependencies } from '../seller-acceptance-flow';

/**
 * `legal.erase-seller-acceptances` (seller sign-up PR 0.6b): deletes every acceptance of a seller whose
 * application was purged before it was ever approved. Rule `system`; the only use case that deletes an
 * acceptance. `legal` cannot know who was purged: `sellers` checks its lasting mark before it asks.
 */
export class EraseSellerAcceptances extends UseCase<
  { readonly sellerId: Id<'Seller'> },
  { readonly erased: number },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.erase-seller-acceptances',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerAcceptanceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    { market, actor }: CallContext,
    { sellerId }: { readonly sellerId: Id<'Seller'> },
  ): Promise<Result<{ readonly erased: number }, { readonly code: 'access.denied' }>> {
    if (actor.kind !== 'system') return err({ code: 'access.denied' });
    return this.deps.unitOfWork.run(market, async () =>
      ok({ erased: await this.deps.acceptances.deleteOf(market, sellerId, this.deps.clock.now()) }),
    );
  }
}
