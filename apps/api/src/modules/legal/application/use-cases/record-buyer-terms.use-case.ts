import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BuyerTermsAgreement, BuyerTermsFailure } from '../../contracts/buyer-terms.facade';
import { recordBuyerTerms, type BuyerTermsDependencies } from '../buyer-terms-flow';

/**
 * `legal.record-buyer-terms`: which version of the Terms of use a customer accepted by signing up or
 * placing an order. Rule `system`: called by the subscriptions of customers. Facade only.
 */
export class RecordBuyerTerms extends UseCase<
  BuyerTermsAgreement,
  { readonly recorded: boolean },
  BuyerTermsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.record-buyer-terms',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BuyerTermsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: BuyerTermsAgreement) {
    return recordBuyerTerms(this.deps, context, input);
  }
}
