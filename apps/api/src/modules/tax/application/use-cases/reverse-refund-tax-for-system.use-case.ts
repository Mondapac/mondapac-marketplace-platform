import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { RefundTaxAnswer, TaxFailure } from '../../contracts/tax.facade';
import { reverseRefundTax } from '../reverse-flow';

/**
 * `tax.reverse-refund-tax-for-system`: the system twin of `tax.reverse-refund-tax` (tax design
 * 5.2, the `anonymous` / `system` pair). The platform's own cancels (an unanswered order
 * expires, a ready deadline passes, a pickup is never collected) run in `ordering`'s jobs as the
 * system actor, which the `anonymous` rule never admits. Same arithmetic on frozen values only;
 * reads nothing, returns no personal data. Not exposed over HTTP.
 */
export class ReverseRefundTaxForSystem extends UseCase<
  { readonly lines: unknown; readonly charges: unknown },
  RefundTaxAnswer,
  TaxFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.reverse-refund-tax-for-system',
    rule: { kind: 'system' },
  };

  constructor(gate: UseCaseGate) {
    super(gate);
  }

  protected handle(
    _context: CallContext,
    input: { readonly lines: unknown; readonly charges: unknown },
  ) {
    return Promise.resolve(reverseRefundTax(input));
  }
}
