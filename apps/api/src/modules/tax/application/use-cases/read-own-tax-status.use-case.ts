import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OwnTaxStatus } from '../../contracts/own-tax-status.contract';
import { readOwnTaxStatus } from '../own-registration-flow';
import type { TaxDependencies } from '../tax-dependencies';

/**
 * `tax.read-own-tax-status`: whether Mondapac is registered now, for the payout run. Rule `system`. Not
 * exposed over HTTP.
 */
export class ReadOwnTaxStatus extends UseCase<
  Record<string, never>,
  OwnTaxStatus,
  { readonly code: 'tax.unavailable' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.read-own-tax-status',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return readOwnTaxStatus(this.deps, context);
  }
}
