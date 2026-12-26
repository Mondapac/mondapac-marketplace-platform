import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_STRATEGY_MANAGE } from '../../contracts/permissions';
import type { TaxDependencies } from '../tax-dependencies';
import {
  createRateVersion,
  type DraftInput,
  type RateVersionFailure,
  type VersionChanged,
} from '../rate-version-flow';

/** `tax.create-rate-version`: an admin prepares a rate version (protected key). */
export class CreateRateVersion extends UseCase<DraftInput, VersionChanged, RateVersionFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.create-rate-version',
    rule: { kind: 'permissions', allOf: [TAX_STRATEGY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: DraftInput) {
    return createRateVersion(this.deps, context, input);
  }
}
