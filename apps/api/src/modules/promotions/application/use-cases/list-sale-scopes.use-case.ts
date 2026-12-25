import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SaleScope } from '../../contracts/promotions.facade';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { saleScopes } from '../sale-prices-flow';

/**
 * `promotions.list-sale-scopes`: the sellers and goods a live sale may lower the price of (marketing
 * plan PR 2.6; the buyer site's Offers page looks for its candidates there). Anonymous: ids of
 * public goods and stores, never which promotion, its reward, its budget or who pays for it.
 */
export class ListSaleScopes extends UseCase<
  Record<string, never>,
  readonly SaleScope[],
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-sale-scopes',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<readonly SaleScope[], PromotionsFailure>> {
    return saleScopes(this.deps, context);
  }
}
