import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_STRATEGY_MANAGE } from '../../contracts/permissions';
import type { TaxDependencies } from '../tax-dependencies';
import {
  scheduleRateVersion,
  type DecisionInput,
  type RateVersionFailure,
  type VersionChanged,
} from '../rate-version-flow';

/** `tax.schedule-rate-version`: an admin schedules a draft: protected key, reason and two-step code. */
export class ScheduleRateVersion extends UseCase<
  DecisionInput & { readonly followsId: unknown },
  VersionChanged,
  RateVersionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.schedule-rate-version',
    rule: { kind: 'permissions', allOf: [TAX_STRATEGY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: DecisionInput & { readonly followsId: unknown }) {
    return scheduleRateVersion(this.deps, context, input);
  }
}
