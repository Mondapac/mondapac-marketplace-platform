import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_STRATEGY_VIEW } from '../../contracts/permissions';
import type { TaxDependencies } from '../tax-dependencies';
import {
  listRateVersions,
  type RateVersionFailure,
  type RateVersionListView,
} from '../rate-version-flow';

export type {
  RateVersionFailure,
  RateVersionListView,
  RateVersionView,
} from '../rate-version-flow';

/** `tax.list-rate-versions`: the Market's rate versions and its built-in rates, for the Tax rates page. */
export class ListRateVersions extends UseCase<
  Record<string, never>,
  RateVersionListView,
  RateVersionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.list-rate-versions',
    rule: { kind: 'permissions', allOf: [TAX_STRATEGY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return listRateVersions(this.deps, context);
  }
}
