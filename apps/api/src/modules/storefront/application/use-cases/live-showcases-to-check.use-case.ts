import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { allLiveShowcases, type LiveShowcase } from '../live-showcases-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.live-showcases-to-check`: every showcase of the Market that is live now, with its
 * live version, for search's 15-minute health job (design v5, section 5). Rule `system`; the same
 * facts a buyer read gives, for all live showcases. In-process only.
 */
export class LiveShowcasesToCheck extends UseCase<
  Record<string, never>,
  readonly LiveShowcase[],
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.live-showcases-to-check',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return allLiveShowcases(this.deps, context);
  }
}
