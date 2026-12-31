import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CommissionTaxTerms } from '../../domain/commission-tax';
import { readCommissionTaxTerms } from '../commission-tax-terms';
import type { TaxDependencies } from '../tax-dependencies';

/**
 * `tax.read-commission-tax-terms`: the tax on Mondapac's commission now, for a signed-in seller's preview
 * of a sale (`commission-payouts`). A rate and a method, the same for every seller of the Market. Not
 * exposed over HTTP.
 */
export class ReadCommissionTaxTerms extends UseCase<
  Record<string, never>,
  CommissionTaxTerms | null,
  { readonly code: 'tax.unavailable' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.read-commission-tax-terms',
    rule: { kind: 'own-resources' },
    // A Market-wide rate: a page a seller sees before approval may name it.
    whenSellerNotApproved: 'allow',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<CommissionTaxTerms | null, { readonly code: 'tax.unavailable' }>> {
    return readCommissionTaxTerms(this.deps, context);
  }
}
