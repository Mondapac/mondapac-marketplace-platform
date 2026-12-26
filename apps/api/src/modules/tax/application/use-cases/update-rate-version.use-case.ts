import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_STRATEGY_MANAGE } from '../../contracts/permissions';
import type { TaxDependencies } from '../tax-dependencies';
import {
  updateRateVersion,
  type DraftInput,
  type VersionInput,
  type RateVersionFailure,
  type VersionChanged,
} from '../rate-version-flow';

/** `tax.update-rate-version`: an admin changes a draft (protected key). */
export class UpdateRateVersion extends UseCase<
  DraftInput & VersionInput,
  VersionChanged,
  RateVersionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.update-rate-version',
    rule: { kind: 'permissions', allOf: [TAX_STRATEGY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: DraftInput & VersionInput) {
    return updateRateVersion(this.deps, context, input);
  }
}
