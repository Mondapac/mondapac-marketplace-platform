import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BuyerTermsChange, BuyerTermsFailure } from '../../contracts/buyer-terms.facade';
import { readBuyerTermsChange, type BuyerTermsDependencies } from '../buyer-terms-flow';

/**
 * `legal.buyer-terms-change`: the published Terms of use when they replaced a version, for the mail
 * that tells customers. Rule `system`. Facade only.
 */
export class ReadBuyerTermsChange extends UseCase<
  Record<string, never>,
  BuyerTermsChange | null,
  BuyerTermsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.buyer-terms-change',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BuyerTermsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return readBuyerTermsChange(this.deps, context);
  }
}
