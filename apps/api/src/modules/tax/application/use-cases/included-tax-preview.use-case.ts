import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { IncludedTaxAnswer } from '../../contracts/tax-preview.facade';
import type { TaxFailure } from '../../contracts/tax.facade';
import { includedTax } from '../included-tax-flow';
import type { TaxDependencies } from '../tax-dependencies';

/**
 * `tax.included-tax-preview`: the tax inside a cart's lines, as one sum, for `cart` to show. Rule
 * `anonymous` (a guest has a cart too): the Market's tax rates are public and the answer holds no
 * personal data. The amounts are the server's prices and the codes catalog's, never a request's.
 * Not exposed over HTTP; an order is taxed by `tax.calculate-tax` only.
 */
export class IncludedTaxPreview extends UseCase<
  { readonly lines: unknown },
  IncludedTaxAnswer,
  TaxFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.included-tax-preview',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly lines: unknown }) {
    return includedTax(this.deps, context, input);
  }
}
