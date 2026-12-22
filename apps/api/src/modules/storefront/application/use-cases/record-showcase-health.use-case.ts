import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ShowcaseHealthReport } from '../../contracts/storefront.facade';
import { recordShowcaseHealth, type RecordShowcaseHealthFailure } from '../showcase-health-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.record-showcase-health`: stores what search's 15-minute job found each live showcase
 * showing (design v5, section 5), for the admin list's "Needs attention" view. Rule `system`.
 * Counts and states only. In-process only.
 */
export class RecordShowcaseHealth extends UseCase<
  { readonly reports: readonly ShowcaseHealthReport[] },
  { readonly recorded: number },
  RecordShowcaseHealthFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.record-showcase-health',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly reports: readonly ShowcaseHealthReport[] },
  ) {
    return recordShowcaseHealth(this.deps, context, input);
  }
}
