import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_STRATEGY_MANAGE } from '../../contracts/permissions';
import type { TaxDependencies } from '../tax-dependencies';
import {
  discardRateVersion,
  type VersionInput,
  type RateVersionFailure,
  type VersionChanged,
} from '../rate-version-flow';

/** `tax.discard-rate-version`: an admin discards a draft (protected key). */
export class DiscardRateVersion extends UseCase<VersionInput, VersionChanged, RateVersionFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.discard-rate-version',
    rule: { kind: 'permissions', allOf: [TAX_STRATEGY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: VersionInput) {
    return discardRateVersion(this.deps, context, input);
  }
}
