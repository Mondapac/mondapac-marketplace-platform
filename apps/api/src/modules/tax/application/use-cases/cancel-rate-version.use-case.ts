import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_STRATEGY_MANAGE } from '../../contracts/permissions';
import type { TaxDependencies } from '../tax-dependencies';
import {
  cancelRateVersion,
  type DecisionInput,
  type RateVersionFailure,
  type VersionChanged,
} from '../rate-version-flow';

/** `tax.cancel-rate-version`: an admin cancels a version before its start: protected key, reason and two-step code. */
export class CancelRateVersion extends UseCase<DecisionInput, VersionChanged, RateVersionFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.cancel-rate-version',
    rule: { kind: 'permissions', allOf: [TAX_STRATEGY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: DecisionInput) {
    return cancelRateVersion(this.deps, context, input);
  }
}
