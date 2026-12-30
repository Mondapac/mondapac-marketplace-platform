import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CartRepository } from '../ports/cart.repository';
import type { SavedItemRepository } from '../ports/saved-item.repository';

export interface ForgetBuyerCartInput {
  readonly accountId: Id<'Account'>;
}

export interface ForgetBuyerCartOutput {
  readonly carts: number;
  readonly savedItems: number;
}

export interface ForgetBuyerCartDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly carts: CartRepository;
  readonly saved: SavedItemRepository;
}

/**
 * `cart.forget-buyer-cart`: account erasure deletes the buyer's carts of the Market with their lines
 * and the items saved for later, so none waits for the purge (90 days and one year). Rule `system`:
 * the customers deletion job calls it through the cart privacy facade, after identity ended the
 * sessions and erased the account. Safe to run twice. Not exposed over HTTP.
 */
export class ForgetBuyerCart extends UseCase<
  ForgetBuyerCartInput,
  ForgetBuyerCartOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'cart.forget-buyer-cart',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ForgetBuyerCartDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ForgetBuyerCartInput,
  ): Promise<Result<ForgetBuyerCartOutput, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    return this.deps.unitOfWork.run<ForgetBuyerCartOutput, never>(market, async () =>
      ok({
        carts: await this.deps.carts.deleteAllOfAccount(market, input.accountId),
        savedItems: await this.deps.saved.deleteAllOfAccount(market, input.accountId),
      }),
    );
  }
}
