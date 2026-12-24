import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SalePrice, SaleUnit } from '../../contracts/promotions.facade';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { salePrices } from '../sale-prices-flow';

/**
 * `promotions.list-sale-prices`: the price one unit costs any buyer now, where a sale makes it lower
 * (marketing plan PR 2.5; search, the product card and the product page). Anonymous: a price and
 * when it ends, never which promotion, its budget, its limits or who pays for it.
 */
export class ListSalePrices extends UseCase<
  { readonly units: readonly SaleUnit[] },
  ReadonlyMap<string, SalePrice>,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-sale-prices',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly units: readonly SaleUnit[] },
  ): Promise<Result<ReadonlyMap<string, SalePrice>, PromotionsFailure>> {
    return salePrices(this.deps, context, input.units);
  }
}
