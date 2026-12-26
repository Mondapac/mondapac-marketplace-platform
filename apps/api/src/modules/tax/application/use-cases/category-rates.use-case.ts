import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CategoryRatesAnswer, TaxFailure } from '../../contracts/tax.facade';
import { categoryRates } from '../calculate-flow';
import type { TaxDependencies } from '../tax-dependencies';

/**
 * `tax.category-rates`: the rate of each tax category code under the Market's strategy in force,
 * for the goods of the signed-in approved seller (own resources: the Market's rates and the
 * seller's own registration). For the seller previews of `pricing` and `promotions`; not exposed
 * over HTTP.
 */
export class CategoryRates extends UseCase<
  { readonly codes: unknown },
  CategoryRatesAnswer,
  TaxFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.category-rates',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly codes: unknown }) {
    return categoryRates(this.deps, context, input);
  }
}
